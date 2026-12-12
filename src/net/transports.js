// ============================================================
//  MULTIPLAYER — 區域網路 2–4 人合作（方式 2：公用信令 + 自動房間名）
// ============================================================
export const NET_VERSION = '11.82'; // 11.82：踢擊、受身（kick／ukm 事件、輸入的 kc）； 11.81：人形機甲的收尾姿勢（flp 事件，docs/mech-flair-design.md）； 11.80：外殼機體的新招式與機身姿勢（新事件 ap；一般敵人也會送 bmv 的整台動作）； 11.79：34 種非機甲／載具類的敵人換成組合機體（生成紀錄的 sh 可以是 { legs, core, head, arms }、shf＝倒掛、fk＝專屬敵人的種類）、六種新敵人（siege／qtank／scout／patrol3／crawlmine／cmdcar）； 11.78：9 種步行機／作業機換成三足的機體（外殼 trike，左右與上方的配件）； 11.77：12 種無人機換成四足的小型機（外殼 quaddrone，兩側的武器與設備）； 11.76：裝甲車、壩頂巡邏砲車、高壓水砲車、魚叉拖車換成六足的砲車（外殼 hexcart），生成紀錄的 shs＝外殼兩側換上的設備； 11.75：魚叉拖車、煙幕投射車、燃料洩漏車、炸藥礦車也換成四足的砲車； 11.74：各地圖專屬的砲車（patrol／skater／watercannon）換成四足的砲車（外殼 quadcart、生成紀錄的 shh＝換上的主砲）； 11.73：步行砲台換成四足的砲擊機（外殼 quadcannon、nw_hcan／nw_acan、外觀的變化）； 11.72：所有種類的步行機換成逆足步行機（外殼 gunwalker、頭頂機槍 nw_hmg、生成紀錄的 sa＝數值用的零件）； 11.71：步兵機甲 HOPLITE（敵人類型 hoplite_*、外殼 trooper）； 11.70：重裝機甲 MAULER（敵人類型 mauler_*、生成紀錄的 sh＝整台的外殼）； 11.69：敵人的垃圾話（bark 的鍵帶說話者與目標）、Boss 駕駛員的對白（btalk 事件）； 11.68：槍聲改良（shot 多傳槽位、轉送 mslTube）； 11.67：客機的結果畫面三選一、委託報酬 jrew； 11.66：客機的傳說模組（lgz／lgf、msg 的 to、cpick 的 ti）、僚機的 wcomm、大廳的 hire、快照 aq 的轟炸機旗標； 11.65：空戰素材的 amat 事件、campView 的 wr（多人自由出擊的僚機）； 11.64：自由出擊的空域多人（開局的 ao、快照的 mis.ao、輸入的 ml、空域敵機的 aw）； 11.63：多人的空戰區段（輸入的 ai、快照的 aq／am）； 11.62：多人時的宿敵（nemrec／nemdown／nemsay、ready 的 nem）； 11.61：委託板的多人（campView 的 rule、大廳的 pvpSet.job）； 11.60：依部位的受擊反應（hr 事件的 p）、螳螂的捕捉（carry 夾在鐮刃之間）、垂直主題的深層（地物、環境事件）； 11.59：Boss 的新招式（bmv 事件：整台的動作）、b3Dm 的招式倍率； 11.58：猛禽的抓投（狀態效果 carry、片段 rSnatch）、快照的 bf（Boss 身體區域的累積，HUD 的耐久條）； 11.57：Boss 快照的 bt 多帶打壞的部位機能（客機的機獸照樣藏起被打壞的武器）； 11.56：無邊界地圖（地圖上下左右相接、大小與生成不同，docs/torus-map-design.md）； 11.55：敵人的閃避（dgv 事件：側翻、滑鏟、後空翻、空中側翻）； 11.54：命中只看模型的外框、Boss 的身體部位破壞（快照的 bd）； 11.53：機獸的代號（名稱改了）、方舟的艦內維修機庫多了機獸機庫的籠位（地圖的障礙物不同）； 11.50：機獸（八隻新 Boss beast_*、看不到的部位 bp_none、主線的機獸出擊 c1b～c7b、bossVis 的 32＝在空中）； 11.49：節奏設定組（開局訊息的 ps＝房主選的設定組，客機的移動預測也照它）； 11.48：人形機甲的部位判定（pop 事件的 pc＝被打中的區塊閃紅、特效 mechChips）； 11.47：武器的槍口（子彈與導彈的發射位置、導彈依序從各發射管射出，各端的發射點要一致）； 11.46：新零件 HD-ARACHNE 複眼頭 h_spd（舊版不認得）； 11.45：環境陷阱第二版（圓形擴散的波、新陷阱 pulse／substation／watertower／o2tank／slagpot／ammorack）； 11.44：地圖上會動的載具（mvf／mvw／mvd／mvg／mvk 事件，docs/map-vehicles-design.md）； 11.43：地圖互動裝置第二版（拿掉雷達站、回復站加快）； 11.42：方舟的船體改版（多層甲板、側舷的壕溝、艦內維修機庫：地圖生成不同，docs/ark-redesign.md）； 11.41：改名 MECH CORDON（PeerJS／BroadcastChannel 的名稱、伺服器注入的全域變數）； 11.40：Boss 變難（結構損傷 sc、bt 的裝甲殼）； 11.38：拿掉區段類型「潛入」（舊版房主會開出新版不認得的潛入區段）； 11.37：大廳的房間模式「任務」ops（自由出擊的作戰設定，pvpSet.foSum）、紀錄點 cck 帶 free／fr； 11.36：潛入的改良（無線電倒數、局部警報、通訊中繼塔 relay、campView 的 sv.cl／lc）； 11.35：新主題方舟 ark 與 4 種專屬敵人、第 8 章、第 7、8 章的 6 隻新 Boss（anvil／salamander／gantry／deckgun／reactor／sovereign）； 11.34：新主題火山熔爐帶 volcano 與 4 種專屬敵人、熔岩； 11.33：主線的追擊、大規模戰場、大型兵器、空戰區段（campView 的 sv.rings、區段類型）、素材掉落 mat_*、零件掉落 lootPart、調校（pilot 的 tn）； 11.32：敵人詞綴（生成紀錄的 af、快照的 af）； 11.31：主線的潛入與撤離區段（探照燈塔 seclight、campView 的 sv、回收物資 salvage）； 11.30：洋上都市與高空軌道的街區、橋、下層平台改了（地圖生成不同）； 11.29：敵兵喊話每個事件 10 句（b_<事件>0～9）； 11.28：屏障的閃光 shieldFlare、無敵時間 inv 事件、bt 旗標 8＝脈衝裝甲； 11.27：客機輸入的 fp 3＝俯視的面向游標； 11.26：three.js r187（各端的模型與子彈發射點要同一版）
export const PLAYER_PALS = ['player', 'ally', 'p3', 'p4'];
export const PLAYER_COLORS = ['#5cc8ff', '#80ffb0', '#ffb060', '#d070ff'];
export const SIGNALS = ['集火！', '救我！', '撤退！', '謝謝', '等等', '出發！'];
export const MAX_ROOMS = 8;
// ICE：STUN + 免費 TURN 中繼（區網直連失敗時的備援；relay 模式會經網際網路繞一圈，延遲較高）
function ICE_SERVERS() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const mode = localStorage.getItem('mech_cordon_relay') || 'auto';
  if (mode !== 'off') {
    list.push({
      urls: [
        'turn:openrelay.metered.ca:80',
        'turn:openrelay.metered.ca:443',
        'turn:openrelay.metered.ca:443?transport=tcp',
      ],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    });
    try {
      const c = JSON.parse(localStorage.getItem('mech_cordon_turn') || 'null');
      if (c && c.url) list.push({ urls: c.url, username: c.user || '', credential: c.pass || '' });
    } catch (e) {}
  }
  return list;
}
// 解除 Chrome 的區網位址 mDNS 匿名：取得（並立即釋放）麥克風權限後，WebRTC 會改用真實區網 IP，直連成功率大增
export async function unmaskLocalIp(log) {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    localStorage.setItem('mech_cordon_unmask', '1');
    log('已取得權限：之後的連線會使用真實區網 IP（可重新按「連線診斷」確認 mDNS 匿名數變 0）');
    return true;
  } catch (e) {
    log('未取得麥克風權限（' + (e.name || e) + '）：仍會以 mDNS 匿名位址連線');
    return false;
  }
}
// 連線診斷：蒐集 ICE candidate 類型，判斷區網直連是否可行
export async function iceDiag(log) {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS() });
  pc.createDataChannel('d');
  const types = { host: 0, srflx: 0, relay: 0, mdns: 0 };
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const c = e.candidate.candidate;
    if (/ typ host/.test(c)) {
      types.host++;
      if (/\.local /.test(c)) types.mdns++;
    } else if (/ typ srflx/.test(c)) types.srflx++;
    else if (/ typ relay/.test(c)) types.relay++;
  };
  const off = await pc.createOffer();
  await pc.setLocalDescription(off);
  await new Promise((r) => setTimeout(r, 4000));
  pc.close();
  const msg = [
    `區網候選 ${types.host}（其中 mDNS 匿名 ${types.mdns}）`,
    `公網候選 ${types.srflx}`,
    `中繼候選 ${types.relay}`,
  ].join('　');
  let hint = '';
  if (!types.host)
    hint = '　⚠ 完全沒有區網候選：瀏覽器可能關閉了 WebRTC 或安裝了「防止 WebRTC 洩漏 IP」的擴充功能／設定';
  else if (types.mdns === types.host)
    hint = '　ⓘ 區網位址以 mDNS 匿名（Chrome 預設）：對方裝置必須能解析 mDNS，路由器若開了 AP 隔離會失敗';
  if (!types.srflx) hint += '　⚠ 無公網候選：STUN 被擋，可能有代理或防火牆';
  if (!types.relay) hint += '　ⓘ 中繼伺服器目前不可用（免費 TURN 可能忙碌）';
  log(msg + hint);
  return types;
}

// ---------- 傳輸層：PeerJS（跨裝置）與 BroadcastChannel（同一台電腦兩個分頁測試） ----------
export class PeerTransport {
  constructor(prefix) {
    this.prefix = prefix;
    this.peer = null;
    this.conns = new Map();
    this.onConn = null;
    this.onMsg = null;
    this.onClose = null;
  }
  open(id) {
    return new Promise((res, rej) => {
      if (!window.Peer) {
        rej(new Error('PeerJS 未載入（需要網際網路）'));
        return;
      }
      const p = new Peer(id || undefined, {
        debug: 0,
        config: { iceServers: ICE_SERVERS(), iceTransportPolicy: 'all' },
      });
      this.peer = p;
      const to = setTimeout(() => rej(new Error('信令伺服器逾時')), 12000);
      p.on('open', (pid) => {
        clearTimeout(to);
        this.id = pid;
        res(pid);
      });
      p.on('error', (e) => {
        clearTimeout(to);
        if (e.type === 'unavailable-id') rej(new Error('idtaken'));
        else rej(e);
      });
      p.on('connection', (c) => this.wire(c, true));
    });
  }
  wire(c, incoming) {
    c.on('open', () => {
      this.conns.set(c.peer, c);
      if (this.onConn) this.onConn(c.peer, incoming, c.metadata || {});
    });
    c.on('data', (d) => {
      if (this.onMsg) this.onMsg(c.peer, d);
    });
    c.on('close', () => {
      this.conns.delete(c.peer);
      if (this.onClose) this.onClose(c.peer);
    });
    c.on('error', () => {
      this.conns.delete(c.peer);
      if (this.onClose) this.onClose(c.peer);
    });
  }
  connect(peerId, meta) {
    return new Promise((res, rej) => {
      const c = this.peer.connect(peerId, { reliable: false, serialization: 'json', metadata: meta });
      let done = false;
      const fin = (ok, v) => {
        if (done) return;
        done = true;
        clearTimeout(to);
        this.peer.off('error', onErr);
        ok ? res(v) : rej(v);
      };
      const to = setTimeout(() => {
        if (!c.open) {
          try {
            c.close();
          } catch (e) {}
          fin(false, new Error('連線逾時'));
        }
      }, 9000);
      const onErr = (e) => {
        if (e.type === 'peer-unavailable' && String(e.message || '').includes(peerId))
          fin(false, new Error('unavailable'));
      };
      this.peer.on('error', onErr);
      c.on('open', () => fin(true, c.peer));
      c.on('error', (e) => fin(false, e));
      this.wire(c, false);
    });
  }
  send(peerId, obj) {
    const c = this.conns.get(peerId);
    if (c && c.open) {
      try {
        c.send(obj);
      } catch (e) {}
    }
  }
  broadcast(obj) {
    for (const c of this.conns.values())
      if (c.open) {
        try {
          c.send(obj);
        } catch (e) {}
      }
  }
  close(peerId) {
    const c = this.conns.get(peerId);
    if (c) {
      try {
        c.close();
      } catch (e) {}
      this.conns.delete(peerId);
    }
  }
  destroy() {
    try {
      if (this.peer) this.peer.destroy();
    } catch (e) {}
    this.conns.clear();
  }
}
export class LocalTransport {
  // 同一瀏覽器多分頁（測試用）：BroadcastChannel 模擬點對點
  constructor(prefix) {
    this.prefix = prefix;
    this.conns = new Map();
    this.onConn = null;
    this.onMsg = null;
    this.onClose = null;
    this.ch = new BroadcastChannel('mech-cordon-lan');
    this.ch.onmessage = (e) => this.recv(e.data);
    this.alive = new Map();
    this.hbLast = performance.now();
    this.hb = setInterval(() => {
      // 自己的分頁剛才卡住（建模型、編譯著色器）：排隊中的訊息還沒處理，重新起算，不要誤判對方斷線
      const now = performance.now();
      if (now - this.hbLast > 2000) for (const pid of this.alive.keys()) this.alive.set(pid, now);
      this.hbLast = now;
      for (const [pid, t] of this.alive) {
        // 同一台電腦的分頁：生成地圖時可能卡住好幾秒（SwiftShader），不要太快判定斷線
        if (performance.now() - t > 8000) {
          this.alive.delete(pid);
          if (this.conns.has(pid)) {
            this.conns.delete(pid);
            if (this.onClose) this.onClose(pid);
          }
        }
      }
    }, 1000);
  }
  open(id) {
    this.id = id || 'local-' + Math.random().toString(36).slice(2, 8);
    return Promise.resolve(this.id);
  }
  post(o) {
    this.ch.postMessage(Object.assign({ from: this.id }, o));
  }
  recv(o) {
    if (o.from === this.id) return;
    if (o.k === 'dial' && o.to === this.id) {
      this.conns.set(o.from, true);
      this.post({ k: 'accept', to: o.from, meta: o.meta });
      if (this.onConn) this.onConn(o.from, true, o.meta || {});
      return;
    }
    if (o.k === 'accept' && o.to === this.id) {
      this.conns.set(o.from, true);
      const r = this.pending && this.pending[o.from];
      if (r) {
        r.res(o.from);
        delete this.pending[o.from];
      }
      if (this.onConn) this.onConn(o.from, false, {});
      return;
    }
    if (o.k === 'ping' && o.to === this.id) {
      this.post({ k: 'pong', to: o.from });
      return;
    }
    if (o.k === 'pong' && o.to === this.id) {
      this.alive.set(o.from, performance.now());
      return;
    }
    if (o.k === 'msg' && o.to === this.id) {
      this.alive.set(o.from, performance.now());
      if (this.onMsg) this.onMsg(o.from, o.d);
      return;
    }
    if (o.k === 'bye' && o.to === this.id) {
      this.conns.delete(o.from);
      if (this.onClose) this.onClose(o.from);
    }
  }
  connect(peerId, meta) {
    return new Promise((res, rej) => {
      this.pending = this.pending || {};
      this.pending[peerId] = { res, rej };
      this.post({ k: 'dial', to: peerId, meta });
      setTimeout(() => {
        if (this.pending[peerId]) {
          delete this.pending[peerId];
          rej(new Error('unavailable'));
        }
      }, 800);
    });
  }
  send(peerId, obj) {
    if (this.conns.has(peerId)) this.post({ k: 'msg', to: peerId, d: obj });
  }
  broadcast(obj) {
    for (const pid of this.conns.keys()) this.post({ k: 'msg', to: pid, d: obj });
  }
  close(peerId) {
    this.post({ k: 'bye', to: peerId });
    this.conns.delete(peerId);
  }
  destroy() {
    for (const pid of this.conns.keys()) this.post({ k: 'bye', to: pid });
    clearInterval(this.hb);
    this.ch.close();
  }
}

// ---------- 伺服器中繼（方式 1：房主電腦跑 mech-cordon-server.exe，所有訊息經伺服器轉送） ----------
export class WsTransport {
  constructor() {
    this.conns = new Map();
    this.onConn = null;
    this.onMsg = null;
    this.onClose = null;
    this.pending = {};
    this.roomCb = null;
  }
  open() {
    return new Promise((res, rej) => {
      const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
      const ws = new WebSocket(url);
      this.ws = ws;
      const to = setTimeout(() => rej(new Error('伺服器無回應')), 8000);
      ws.onopen = () => {};
      ws.onerror = () => {
        clearTimeout(to);
        rej(new Error('無法連線到伺服器'));
      };
      ws.onclose = () => {
        for (const pid of [...this.conns.keys()]) {
          this.conns.delete(pid);
          if (this.onClose) this.onClose(pid);
        }
        if (this.onShutdown) this.onShutdown();
      };
      ws.onmessage = (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch (e) {
          return;
        }
        switch (m.t) {
          case 'hello':
            clearTimeout(to);
            this.id = m.id;
            res(m.id);
            break;
          case 'conn':
            this.conns.set(m.from, true);
            this.send0({ t: 'accept', to: m.from });
            if (this.onConn) this.onConn(m.from, true, m.meta || {});
            break;
          case 'accept':
            {
              this.conns.set(m.from, true);
              const p = this.pending[m.from];
              if (p) {
                clearTimeout(p.to);
                p.res(m.from);
                delete this.pending[m.from];
              }
              if (this.onConn) this.onConn(m.from, false, {});
            }
            break;
          case 'noroute':
            {
              const p = this.pending[m.to];
              if (p) {
                clearTimeout(p.to);
                p.rej(new Error('unavailable'));
                delete this.pending[m.to];
              }
            }
            break;
          case 'from':
            if (this.onMsg) this.onMsg(m.from, m.d);
            break;
          case 'close':
            this.conns.delete(m.from);
            if (this.onClose) this.onClose(m.from);
            break;
          case 'rooms':
            if (this.roomCb) {
              this.roomCb(m.list);
              this.roomCb = null;
            }
            break;
          case 'shutdown':
            if (this.onShutdown) this.onShutdown();
            break;
        }
      };
    });
  }
  send0(o) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o));
  }
  connect(peerId, meta) {
    return new Promise((res, rej) => {
      const to = setTimeout(() => {
        delete this.pending[peerId];
        rej(new Error('連線逾時'));
      }, 6000);
      this.pending[peerId] = { res, rej, to };
      this.send0({ t: 'conn', to: peerId, meta });
    });
  }
  send(peerId, obj) {
    if (this.conns.has(peerId)) this.send0({ t: 'to', to: peerId, d: obj });
  }
  broadcast(obj) {
    for (const pid of this.conns.keys()) this.send0({ t: 'to', to: pid, d: obj });
  }
  close(peerId) {
    this.send0({ t: 'bye', to: peerId });
    this.conns.delete(peerId);
  }
  destroy() {
    try {
      this.ws.onclose = null;
      this.ws.close();
    } catch (e) {}
    this.conns.clear();
  }
  registerRoom(info) {
    this.send0({ t: 'reg', room: info });
  }
  roomInfo(info) {
    this.send0({ t: 'roominfo', room: info });
  }
  unregister() {
    this.send0({ t: 'unreg' });
  }
  listRooms() {
    return new Promise((res) => {
      this.roomCb = res;
      this.send0({ t: 'list' });
      setTimeout(() => {
        if (this.roomCb) {
          this.roomCb = null;
          res([]);
        }
      }, 3000);
    });
  }
}
