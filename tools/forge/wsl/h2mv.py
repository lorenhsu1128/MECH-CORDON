# 模型工坊：Hunyuan3D-2mv（多視角 → 形狀）。用 Hunyuan3D 2.1 的程式（hy3dshape 本身支援 MVImageProcessorV2）
# 載入 2mv 的權重（設定檔的 hy3dgen.shapegen. 已換成 hy3dshape.），在 eng_hunyuan21 環境跑，不改任何環境。
# 用法：python h2mv.py <輸出資料夾> front=<png> [left=<png>] [back=<png>] [right=<png>]
#   視角名稱是 2mv 自己的：front、left（正面順時針轉 90°）、back、right；和設計圖的「右側＝人物的右側」怎麼對應
#   由呼叫端決定（第一次實測見 docs/model-forge-design.md 的多視角）。
#   環境變數 H2MV_STEPS（預設 50）、H2MV_OCTREE（預設 384）、H2MV_SEED（預設 1234）
# 輸出 shape_raw.glb、shape.glb（去掉漂浮物）、stage_shape.json
import sys, os, time, json, torch
R = os.path.expanduser('~/mechsheet/engines/hunyuan21')
sys.path.insert(0, R + '/hy3dshape'); sys.path.insert(0, R)
os.chdir(R)
from PIL import Image

out = sys.argv[1]
views = dict(a.split('=', 1) for a in sys.argv[2:])
os.makedirs(out, exist_ok=True)
t0 = time.time()
from hy3dshape.pipelines import Hunyuan3DDiTFlowMatchingPipeline
from hy3dshape.postprocessors import FloaterRemover, DegenerateFaceRemover

pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained('tencent/Hunyuan3D-2mv', subfolder='hunyuan3d-dit-v2-mv',
                                                         use_safetensors=True)
t1 = time.time()
imgs = {k: Image.open(v).convert('RGBA') for k, v in views.items()}
g = torch.Generator('cuda').manual_seed(int(os.environ.get('H2MV_SEED', 1234)))
mesh = pipe(image=imgs, num_inference_steps=int(os.environ.get('H2MV_STEPS', 50)),
            octree_resolution=int(os.environ.get('H2MV_OCTREE', 384)), guidance_scale=5.0, generator=g)[0]
t2 = time.time()
mesh.export(out + '/shape_raw.glb')
mesh = FloaterRemover()(mesh); mesh = DegenerateFaceRemover()(mesh)
mesh.export(out + '/shape.glb')
st = dict(views=sorted(views), load_sec=round(t1 - t0, 1), gen_sec=round(t2 - t1, 1), faces=int(mesh.faces.shape[0]),
          peak_vram_gb=round(torch.cuda.max_memory_reserved() / 1e9, 2))
json.dump(st, open(out + '/stage_shape.json', 'w'), indent=1)
print('SHAPE', json.dumps(st))
