"""MECH CORDON 的實驗（2026-12-16）第二步：用我們自己的關鍵姿勢當 MotionBricks 的目標（不用 NVIDIA 的範例動捕）。
   cd ~/motionbricks && uv run python /mnt/c/.../tools/motionbricks/fromkeys.py <keys.json> <輸出 json>
keys.json 由 scripts/mb-keys.js 產生：每個片段每個關鍵影格的身體座標（右, 上, 前）骨頭方向。
每個關鍵影格解成 SOMA 骨架的姿勢（參考姿勢的局部變換為底，只轉需要的關節），第一個當起點，依序以後面的為目標補中間。
輸出和 gen.py 相同的格式（每格 Z 朝上的世界座標），另加每段的格數 seg，給 scripts/mb-retarget.js 依關鍵影格的時間對齊。
"""
import json, sys
import numpy as np
import warp as wp
sys.path.insert(0, 'docs/examples')
from _rig import load_rig
from motionbricks.model.contract import MODEL_POSES_PER_TOKEN as P4, MODEL_SAMPLE_RATE as HZ
from motionbricks.model.config import MotionBricksInferenceConfig

# --tok=6,7：限制每段的 token 數（每個 4 格；6～16，預設 8～14）。我們的片段很短，用最短的
TOK = next((tuple(int(x) for x in a[6:].split(',')) for a in sys.argv if a.startswith('--tok=')), None)
CFG = MotionBricksInferenceConfig(allowed_token_counts=TOK) if TOK else None


# ---------- 四元數（x, y, z, w） ----------
def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def qinv(q):
    return np.array([-q[0], -q[1], -q[2], q[3]])


def qrot(q, v):
    u = np.array([q[0], q[1], q[2]])
    return v + 2 * np.cross(u, np.cross(u, v) + q[3] * v)


def qarc(a, b):  # a → b 的最短旋轉
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    d = float(np.dot(a, b))
    if d < -0.9999:
        ax = np.cross(a, [1, 0, 0])
        if np.linalg.norm(ax) < 1e-3:
            ax = np.cross(a, [0, 1, 0])
        ax /= np.linalg.norm(ax)
        return np.array([ax[0], ax[1], ax[2], 0.0])
    c = np.cross(a, b)
    q = np.array([c[0], c[1], c[2], 1 + d])
    return q / np.linalg.norm(q)


def qslerp(q, t):  # 單位 → q 的 t 比例
    if q[3] < 0:
        q = -q
    ang = 2 * np.arccos(np.clip(q[3], -1, 1))
    if ang < 1e-6:
        return np.array([0, 0, 0, 1.0])
    ax = q[:3] / np.sin(ang / 2)
    h = ang * t / 2
    return np.array([*(ax * np.sin(h)), np.cos(h)])


def qfrom_mat(m):
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        return np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4])
    i = int(np.argmax(np.diag(m)))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = np.sqrt(m[i, i] - m[j, j] - m[k, k] + 1) * 2
    q = np.zeros(4)
    q[i] = s / 4
    q[j] = (m[j, i] + m[i, j]) / s
    q[k] = (m[k, i] + m[i, k]) / s
    q[3] = (m[k, j] - m[j, k]) / s
    return q


def frame(r, u):  # 右、上 → 正交的座標軸矩陣（欄＝右、上、前）
    r = np.asarray(r, float)
    u = np.asarray(u, float)
    r /= np.linalg.norm(r)
    u = u - r * np.dot(u, r)
    u /= np.linalg.norm(u)
    f = np.cross(r, u)
    return np.stack([r, u, f], 1)


c = lambda v: np.array([-v[0], v[1], v[2]], float)  # 身體座標（右, 上, 前）→ SOMA 的模型座標（左＝+X, 上, 前）


class Solver:
    def __init__(self, sk):
        self.n = sk.num_joints
        self.par = [sk.joint_parent(i) for i in range(self.n)]
        L = sk.reference_local_transforms.numpy()
        self.Lp, self.Lq = L[:, :3].astype(float), L[:, 3:].astype(float)
        self.ix = {sk.joint_name(i): i for i in range(self.n)}
        self.Wp, self.Wq = self.fk(self.Lq)
        self.Wq0 = self.Wq.copy()

    def fk(self, Lq, root_p=None):
        Wp = np.zeros((self.n, 3))
        Wq = np.zeros((self.n, 4))
        for j in range(self.n):
            p = self.par[j]
            if p < 0:
                Wp[j] = self.Lp[j] if root_p is None else root_p
                Wq[j] = Lq[j]
            else:
                Wq[j] = qmul(Wq[p], Lq[j])
                Wp[j] = Wp[p] + qrot(Wq[p], self.Lp[j])
        return Wp, Wq

    def solve(self, b):
        I = self.ix
        Wq = np.zeros((self.n, 4))
        Wp = np.zeros((self.n, 3))
        # 骨盆：右＝左大腿→右大腿、上＝骨盆的上
        D = frame(c(b['pelvR']), c(b['pelvU'])) @ frame([-1, 0, 0], [0, 1, 0]).T
        hips = I['Hips']
        Wq[hips] = qmul(qfrom_mat(D), self.Wq0[hips])
        ank = self.Wp0y_ank = 0.072
        Wp[hips] = [0, ank + (self.Lp[hips][1] - ank) * b['hipY'], 0]
        Dc = qfrom_mat(frame(c(b['chestR']), c(b['chestU'])) @ frame([-1, 0, 0], [0, 1, 0]).T)
        chest_t = qmul(Dc, self.Wq0[I['Chest']])
        limbs = {}
        for S, s in (('Left', 'l'), ('Right', 'r')):
            limbs[I[S + 'Arm']] = (I[S + 'ForeArm'], c(b['up' + s]))
            limbs[I[S + 'ForeArm']] = (I[S + 'Hand'], c(b['fore' + s]))
            limbs[I[S + 'Leg']] = (I[S + 'Shin'], c(b['thigh' + s]))
            limbs[I[S + 'Shin']] = (I[S + 'Foot'], c(b['shin' + s]))
        feet = {I['LeftFoot']: (I['LeftToeBase'], c(b['footl'])), I['RightFoot']: (I['RightToeBase'], c(b['footr']))}
        spine = {I['Spine1']: 1 / 3, I['Spine2']: 1 / 2, I['Chest']: 1.0}
        neck = {I['Neck1']: 0.5, I['Head']: 1.0}
        for j in range(self.n):
            p = self.par[j]
            if p < 0:
                continue
            Wq[j] = qmul(Wq[p], self.Lq[j])
            Wp[j] = Wp[p] + qrot(Wq[p], self.Lp[j])
            if j in spine:
                # 這一節之後照參考姿勢的局部旋轉，胸口會是哪個朝向
                cur = Wq[j]
                for k in range(j + 1, I['Chest'] + 1):
                    cur = qmul(cur, self.Lq[k])
                d = qmul(chest_t, qinv(cur))
                Wq[j] = qmul(qslerp(d, spine[j]), Wq[j])
            elif j in neck and 'headF' in b:
                # 頭的正面：參考姿勢頭的 +Z
                cur = Wq[j]
                for k in range(j + 1, I['Head'] + 1):
                    cur = qmul(cur, self.Lq[k])
                f = qrot(qmul(cur, qinv(self.Wq0[I['Head']])), np.array([0, 0, 1.0]))
                Wq[j] = qmul(qslerp(qarc(f, c(b['headF'])), neck[j]), Wq[j])
            elif j in limbs:
                ch, tgt = limbs[j]
                d = qrot(Wq[j], self.Lp[ch])
                Wq[j] = qmul(qarc(d, tgt), Wq[j])
            elif j in feet:
                ch, tgt = feet[j]
                d = qrot(Wq[j], self.Lp[ch])
                # 機甲靜止時腳掌朝正前方；人的腳尖方向往下斜：只套「從正前方到目前」的轉動
                ref = qrot(self.Wq0[j], self.Lp[ch])
                want = qrot(qarc(np.array([0, 0, 1.0]), tgt), ref)
                Wq[j] = qmul(qarc(d, want), Wq[j])
        Lq = np.zeros((self.n, 4))
        for j in range(self.n):
            p = self.par[j]
            Lq[j] = Wq[j] if p < 0 else qmul(qinv(Wq[p]), Wq[j])
        L = np.concatenate([self.Lp.copy(), Lq], 1)
        L[hips, :3] = Wp[hips]
        return L


def to_rt(L, rt):  # 根節點換到執行時的座標（Z 朝上）
    L = L.copy()
    rp, rq = np.asarray(rt[:3], float), np.asarray(rt[3:], float)
    L[0, :3] = rp + qrot(rq, L[0, :3])
    L[0, 3:] = qmul(rq, L[0, 3:])
    return L


def run(keys_path, out_path):
    wp.init()
    wp.set_device('cuda:0')
    data = json.load(open(keys_path))
    rig = load_rig('soma')
    sk = rig.skeleton
    sol = Solver(sk)
    rt = np.array(rig.model_to_runtime, float)
    res = {}
    with rig.engine as engine, wp.ScopedStream(engine.stream):
        ctx = engine.create_input(sk)
        tgt = engine.create_input(sk)
        out = engine.create_output(sk)
        for name, clip in data.items():
            poses = [to_rt(sol.solve(k['b']), rt) for k in clip['keys']]
            win = lambda L: wp.array(np.stack([L] * P4).astype(np.float32), dtype=wp.transform)
            cp = win(poses[0])
            frames = [cp.numpy()[-1:]]
            seg = []
            for L in poses[1:]:
                ctx.update_from_poses(cp, stream=engine.stream)
                tgt.update_from_poses(win(L), stream=engine.stream)
                engine.generate_animation(ctx, tgt, out, config=CFG)
                engine.synchronize()
                n = out.num_frames
                frames.append(out.poses[1:n].numpy())
                seg.append(n - 1)
                cp = wp.clone(out.poses[n - P4:n])
            loc = np.concatenate(frames)
            wt = wp.empty(sk.num_joints, dtype=wp.transform)
            pos = []
            for f in loc:
                sk.compute_world_transforms(wp.array(f, dtype=wp.transform), wt)
                pos.append(wt.numpy()[:, :3].round(4).tolist())
            # 目標姿勢本身（對照用）
            tpos = []
            for L in poses:
                sk.compute_world_transforms(wp.array(L.astype(np.float32), dtype=wp.transform), wt)
                tpos.append(wt.numpy()[:, :3].round(4).tolist())
            res[name] = {'clip': name, 'keys': [k['t'] for k in clip['keys']], 'T': clip['T'], 'air': clip['air'],
                         'hz': HZ, 'seg': seg, 'pos': pos, 'tpos': tpos}
            print(f'{name}: {len(pos)} 格（{len(pos) / HZ:.2f} 秒），原本 {clip["T"]} 秒，每段 {seg}')
    wt = wp.empty(sk.num_joints, dtype=wp.transform)
    sk.compute_world_transforms(sk.reference_local_transforms, wt)
    ref = wt.numpy()[:, :3].round(4).tolist()
    json.dump({'joints': [sk.joint_name(i) for i in range(sk.num_joints)], 'ref': ref, 'motions': res}, open(out_path, 'w'))


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if not x.startswith('--')]
    run(a[0], a[1])
