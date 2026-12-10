// 機甲設計圖的 3D 檢視：GLB 轉動觀看（全域 THREE＝遊戲的 three.js 打包：GLTFLoader、OrbitControls）。
// 左鍵拖曳轉動、右鍵平移、滾輪縮放；「自動旋轉」「正面」「側面」「背面」按鈕。
export class Viewer {
  constructor(el) {
    this.el = el;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    el.appendChild(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    this.camera.position.set(0, 0.2, 3);
    this.controls = new THREE.OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotateSpeed = 1.5;
    // 光：three-bundle 的光照照 r128 的單位（強度 ×π），所以數值小
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.35));
    const d1 = new THREE.DirectionalLight(0xffffff, 0.55);
    d1.position.set(2, 3, 2.5);
    this.scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xdfe8ff, 0.25);
    d2.position.set(-2.5, 1.5, -2);
    this.scene.add(d2);
    // 環境貼圖（金屬面不會全黑）：上亮下暗的漸層球
    const pm = new THREE.PMREMGenerator(r);
    const es = new THREE.Scene();
    const g = new THREE.SphereGeometry(5, 32, 16);
    const cols = [];
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) / 5 + 1) / 2;
      cols.push(0.35 + 0.65 * t, 0.37 + 0.63 * t, 0.4 + 0.6 * t);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    es.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    this.scene.environment = pm.fromScene(es, 0.04).texture;
    pm.dispose();
    this.info = document.createElement('div');
    this.info.className = 'vInfo';
    el.appendChild(this.info);
    const tools = document.createElement('div');
    tools.className = 'vTools';
    tools.innerHTML =
      '<button class="small" data-v="auto">自動旋轉</button><button class="small" data-v="0">正面</button>' +
      '<button class="small" data-v="90">右側</button><button class="small" data-v="180">背面</button><button class="small" data-v="270">左側</button>';
    el.appendChild(tools);
    tools.onclick = (e) => {
      const v = e.target.dataset && e.target.dataset.v;
      if (!v) return;
      if (v === 'auto') this.controls.autoRotate = !this.controls.autoRotate;
      else this.face(+v);
    };
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.alive = true;
    const loop = () => {
      if (!this.alive) return;
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      r.render(this.scene, this.camera);
    };
    loop();
  }
  resize() {
    const w = this.el.clientWidth || 1,
      h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  // 從某個方向看（0＝正面：glTF 的 +Z；90＝機體的右側＝−X）
  face(deg) {
    const a = (deg * Math.PI) / 180;
    const t = this.controls.target;
    const d = this.camera.position.distanceTo(t);
    this.controls.autoRotate = false;
    this.camera.position.set(t.x - Math.sin(a) * d, t.y, t.z + Math.cos(a) * d);
    this.controls.update();
  }
  load(url, label) {
    this.info.textContent = `${label}：讀取中…`;
    return new Promise((res, rej) => {
      new THREE.GLTFLoader().load(
        url,
        (gl) => {
          if (!this.alive) return res();
          if (this.model) this.scene.remove(this.model);
          const m = (this.model = gl.scene);
          const box = new THREE.Box3().setFromObject(m);
          const size = box.getSize(new THREE.Vector3()),
            ctr = box.getCenter(new THREE.Vector3());
          const s = 1.6 / Math.max(size.x, size.y, size.z);
          m.scale.setScalar(s);
          m.position.copy(ctr).multiplyScalar(-s);
          this.scene.add(m);
          let tris = 0;
          m.traverse((o) => {
            if (o.isMesh)
              tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
          });
          this.controls.target.set(0, 0, 0);
          this.camera.position.set(0, 0.15, 3.4);
          this.controls.update();
          this.info.textContent = `${label}：${Math.round(tris).toLocaleString()} 個三角形・拖曳轉動、滾輪縮放、右鍵平移`;
          this.loaded = true;
          res();
        },
        (e) => {
          if (e.total) this.info.textContent = `${label}：讀取中 ${Math.round((e.loaded / e.total) * 100)}%`;
        },
        (e) => {
          this.info.textContent = `${label}：讀取失敗`;
          rej(e instanceof Error ? e : new Error(String((e && e.message) || e)));
        },
      );
    });
  }
  dispose() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material)
        for (const mt of [].concat(o.material)) {
          for (const k in mt) if (mt[k] && mt[k].isTexture) mt[k].dispose();
          mt.dispose();
        }
    });
    this.renderer.dispose();
    this.el.innerHTML = '';
  }
}
