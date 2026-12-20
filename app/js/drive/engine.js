/* Driving engine (السوقان): three.js scene, car physics, controls, HUD, camera, minimap, sound.
 * Loaded lazily (dynamic import) only when the user opens the driving section.
 * Levels (maneuvers.js) and the city (city.js) build their world through the World API below.
 *
 * Conventions: ground = XZ plane, y up. Car heading th: forward = (sin th, cos th), right = (-cos th, sin th).
 * Car state is the rear-axle point (realistic pivot for parking). Steering > 0 = turning right.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const DEG = Math.PI / 180;

export const CAR = { L: 2.6, rear: 0.75, front: 0.85, width: 1.78, maxSteer: 0.62 };
CAR.length = CAR.L + CAR.rear + CAR.front;            // 4.2 m
CAR.centerOff = (CAR.L + CAR.front - CAR.rear) / 2;    // rear axle -> body centre

const G = 9.81;
const fwd = (th) => [Math.sin(th), Math.cos(th)];
const rgt = (th) => [-Math.cos(th), Math.sin(th)];

/* ---------- geometry helpers (2D, x/z) ---------- */
export function obb(cx, cz, th, halfLen, halfWid) {
  const f = fwd(th), r = rgt(th);
  const c = (a, b) => [cx + f[0] * a + r[0] * b, cz + f[1] * a + r[1] * b];
  return { cx, cz, th, hl: halfLen, hw: halfWid, axes: [f, r], corners: [c(halfLen, halfWid), c(halfLen, -halfWid), c(-halfLen, -halfWid), c(-halfLen, halfWid)] };
}
function overlapOBB(A, B) {
  for (const ax of [...A.axes, ...B.axes]) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of A.corners) { const d = p[0] * ax[0] + p[1] * ax[1]; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const p of B.corners) { const d = p[0] * ax[0] + p[1] * ax[1]; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}
function overlapCircle(A, x, z, r) {
  const dx = x - A.cx, dz = z - A.cz;
  const lf = clamp(dx * A.axes[0][0] + dz * A.axes[0][1], -A.hl, A.hl);
  const lr = clamp(dx * A.axes[1][0] + dz * A.axes[1][1], -A.hw, A.hw);
  const px = A.cx + A.axes[0][0] * lf + A.axes[1][0] * lr, pz = A.cz + A.axes[0][1] * lf + A.axes[1][1] * lr;
  return (px - x) ** 2 + (pz - z) ** 2 < r * r;
}
export const inRect = (p, x0, x1, z0, z1) => p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1;

/* ---------- textures ---------- */
const texCache = new Map();
function canvasTex(w, h, draw, key) {
  if (key && texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (key) texCache.set(key, t);
  return t;
}
export function signTexture(src) {
  if (texCache.has(src)) return texCache.get(src);
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const img = new Image();
  img.onload = () => { c.getContext('2d').drawImage(img, 8, 8, 240, 240); t.needsUpdate = true; };
  img.src = src;
  texCache.set(src, t);
  return t;
}
// Panonceau under a sign: arrow up = the rule starts here, arrow down = it ends here, both = it continues.
export function panelTexture(kind) {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#111'; g.lineWidth = 10; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#111'; g.strokeStyle = '#111'; g.lineWidth = 12;
    const arrow = (dir) => {
      g.beginPath(); g.moveTo(w / 2, 28); g.lineTo(w / 2, h - 28); g.stroke();
      g.beginPath();
      if (dir < 0) { g.moveTo(w / 2, 18); g.lineTo(w / 2 - 26, 50); g.lineTo(w / 2 + 26, 50); }
      else { g.moveTo(w / 2, h - 18); g.lineTo(w / 2 - 26, h - 50); g.lineTo(w / 2 + 26, h - 50); }
      g.fill();
    };
    if (kind === 'start') arrow(-1);
    else if (kind === 'end') arrow(1);
    else { arrow(-1); arrow(1); }
  }, 'panel-' + kind);
}
export function textSignTexture(key, { bg = '#7a4a24', fg = '#fff', text = '', icon = '' } = {}) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = bg; g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, 22); g.fill();
    g.strokeStyle = fg; g.lineWidth = 8; g.beginPath(); g.roundRect(18, 18, w - 36, h - 36, 14); g.stroke();
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (icon) { g.font = '110px serif'; g.fillText(icon, w / 2, h / 2 - 22); }
    g.font = 'bold 34px Cairo, sans-serif'; g.fillText(text, w / 2, icon ? h - 52 : h / 2);
  }, 'txt-' + key);
}
export function noiseTexture(key, base, spread, size = 256, repeat = 1) {
  const t = canvasTex(size, size, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const im = g.getImageData(0, 0, w, h);
    for (let i = 0; i < im.data.length; i += 4) { const n = (Math.random() - 0.5) * spread; im.data[i] += n; im.data[i + 1] += n; im.data[i + 2] += n; }
    g.putImageData(im, 0, 0);
  }, key);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  return t;
}
function blobTexture() {
  return canvasTex(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    r.addColorStop(0, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }, 'blob');
}

/* ---------- car model ---------- */
const MAT = {};
function mat(color, o = {}) {
  const k = color + JSON.stringify(o);
  return MAT[k] || (MAT[k] = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15, ...o }));
}
// box whose top is narrower and shorter (car cabin / windscreen rake)
function taperBox(w, h, l, sx, sz, shift = 0) {
  const g = new THREE.BoxGeometry(w, h, l), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * sx); p.setZ(i, p.getZ(i) * sz + shift); }
  g.computeVertexNormals(); return g;
}
const CAR_GEO = {};
export function makeCarMesh(color = '#2448b8', { lights = false, taxi = false } = {}) {
  const g = new THREE.Group();
  const body = mat(color, { roughness: 0.28, metalness: 0.55 });
  const glass = mat('#1d2c42', { roughness: 0.05, metalness: 0.9 });
  const dark = mat('#1c1f26', { roughness: 0.7 });
  const G0 = CAR_GEO.body || (CAR_GEO.body = new RoundedBoxGeometry(CAR.width, 0.62, CAR.length, 3, 0.16));
  const G1 = CAR_GEO.cabin || (CAR_GEO.cabin = taperBox(CAR.width - 0.12, 0.56, 2.3, 0.84, 0.7, -0.12));
  const G2 = CAR_GEO.roof || (CAR_GEO.roof = new RoundedBoxGeometry(CAR.width - 0.36, 0.08, 1.5, 2, 0.04));
  const add = (geo, m, x, y, z) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; g.add(me); return me; };
  add(G0, body, 0, 0.62, 0);
  add(G1, glass, 0, 1.2, -0.2);
  add(G2, body, 0, 1.5, -0.28);
  add(new THREE.BoxGeometry(CAR.width + 0.03, 0.18, 0.14), dark, 0, 0.42, CAR.length / 2 - 0.02);     // bumpers
  add(new THREE.BoxGeometry(CAR.width + 0.03, 0.18, 0.14), dark, 0, 0.42, -CAR.length / 2 + 0.02);
  add(new THREE.BoxGeometry(0.62, 0.1, 0.03), dark, 0, 0.6, CAR.length / 2 + 0.01);                    // grille
  add(new THREE.BoxGeometry(0.08, 0.12, 0.22), body, 0.98, 1.0, 0.85); add(new THREE.BoxGeometry(0.08, 0.12, 0.22), body, -0.98, 1.0, 0.85); // mirrors
  if (taxi) add(new THREE.BoxGeometry(0.5, 0.14, 0.22), mat('#ffd43b', { emissive: '#ffd43b', emissiveIntensity: 0.4 }), 0, 1.6, -0.3);
  const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 18); wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.25, 10); rimGeo.rotateZ(Math.PI / 2);
  const tire = mat('#16181d', { roughness: 0.9 }), rim = mat('#c9ced6', { metalness: 0.7, roughness: 0.3 });
  const wheels = [], front = [];
  for (const [x, z, isFront] of [[-0.82, 1.25, 1], [0.82, 1.25, 1], [-0.82, -1.35, 0], [0.82, -1.35, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.33, z); g.add(pivot);
    const w = new THREE.Group(); const t = new THREE.Mesh(wheelGeo, tire); t.castShadow = true; w.add(t); w.add(new THREE.Mesh(rimGeo, rim)); pivot.add(w);
    wheels.push(w); if (isFront) front.push(pivot);
  }
  const out = { group: g, wheels, front };
  const lamp = (c, x, y, z, w = 0.36, on = 0.25) => add(new THREE.BoxGeometry(w, 0.13, 0.05), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: on }), x, y, z);
  lamp('#fff8e1', -0.6, 0.66, CAR.length / 2 + 0.01, 0.34, lights ? 1.2 : 0.3); lamp('#fff8e1', 0.6, 0.66, CAR.length / 2 + 0.01, 0.34, lights ? 1.2 : 0.3);
  const tl = [lamp('#ff2020', -0.62, 0.72, -CAR.length / 2 - 0.01), lamp('#ff2020', 0.62, 0.72, -CAR.length / 2 - 0.01)];
  if (lights) {
    out.tail = tl;
    out.rev = [lamp('#ffffff', -0.32, 0.62, -CAR.length / 2 - 0.01, 0.14, 0), lamp('#ffffff', 0.32, 0.62, -CAR.length / 2 - 0.01, 0.14, 0)];
    // left side of the car = +x in its local frame (right = -x)
    out.blinkL = [lamp('#ff9f1a', 0.86, 0.66, CAR.length / 2, 0.1, 0), lamp('#ff9f1a', 0.86, 0.72, -CAR.length / 2, 0.1, 0)];
    out.blinkR = [lamp('#ff9f1a', -0.86, 0.66, CAR.length / 2, 0.1, 0), lamp('#ff9f1a', -0.86, 0.72, -CAR.length / 2, 0.1, 0)];
  }
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(CAR.width + 1.2, CAR.length + 1.2), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02; g.add(blob);
  return out;
}

/* ---------- steering wheel svg ---------- */
const WHEEL_SVG = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="#1d2433" stroke-width="13"/>
  <circle cx="60" cy="60" r="52" fill="none" stroke="#3a4660" stroke-width="5"/><circle cx="60" cy="60" r="15" fill="#2b3447"/>
  <path d="M10 62 H45 M75 62 H110 M60 75 V110" stroke="#2b3447" stroke-width="11" stroke-linecap="round"/>
  <rect x="55" y="4" width="10" height="13" rx="3" fill="#f08c00"/><text x="60" y="65" font-size="11" font-weight="800" fill="#c9d2e6" text-anchor="middle">B</text></svg>`;

/* ======================================================================= */
export class World {
  constructor(stage, opts) {
    this.stage = stage; this.opts = opts; this.level = opts.level;
    this.THREE = THREE;
    this.obstacles = []; this.updaters = []; this.disposables = [];
    this.warnings = []; this.time = 0; this.running = false; this.done = false;
    this.ground = () => 0;
    this.camMode = this.level.camera || 'chase';
    this.highlights = [];
    this.input = { gas: 0, brake: 0, wheel: 0, wheelHeld: false, keys: new Set() };
    this.sound = localStorage.getItem('permis.drive.sound') !== '0';

    this.buildRenderer();
    this.buildHud();
    this.car = { p: [0, 0], th: 0, v: 0, steer: 0, gear: 'D', hand: false, engine: true, blink: 0, gearChanges: 0, dist: 0 };
    const cm = makeCarMesh('#2448b8', { lights: true });
    this.carMesh = cm; cm.group.rotation.order = 'YXZ'; this.scene.add(cm.group);
    this.level.build(this);
    this.buildMap();
    this.reset();
    this.loop = this.loop.bind(this);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ---------- setup ---------- */
  buildRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    this.renderer = r;
    this.stage.appendChild(r.domElement);
    r.domElement.className = 'drv-canvas';
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    const s = new THREE.Scene();
    s.background = new THREE.Color('#cfe0f3');
    s.fog = new THREE.Fog('#cfe0f3', 70, 260);
    // soft studio reflections on paint and glass (computed once)
    const pm = new THREE.PMREMGenerator(r); s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    s.environmentIntensity = 0.55;
    // sky dome with a vertical gradient
    const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 24, 12), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color('#4f86d1') }, bottom: { value: new THREE.Color('#dce9f6') } },
      vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float h; void main(){ gl_FragColor = vec4(mix(bottom, top, smoothstep(0.0, 0.55, h)), 1.0); }',
    }));
    sky.renderOrder = -1; s.add(sky); this.sky = sky;
    s.add(new THREE.HemisphereLight('#e7f1ff', '#5d6b52', 0.55));
    const sun = new THREE.DirectionalLight('#fff1dc', 2.1); sun.position.set(-30, 60, 25);
    sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 160 }); sun.shadow.camera.updateProjectionMatrix();
    s.add(sun); s.add(sun.target); this.sun = sun;
    this.scene = s;
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 600);
    this.camPos = new THREE.Vector3(0, 6, -10); this.camLook = new THREE.Vector3();
    this.resize = () => {
      const w = this.stage.clientWidth, h = this.stage.clientHeight;
      r.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    };
    this.ro = new ResizeObserver(this.resize); this.ro.observe(this.stage); this.resize();
  }

  buildHud() {
    const L = this.level;
    const el = document.createElement('div');
    el.className = 'drv-hud'; el.dir = 'ltr';
    el.innerHTML = `
      <div class="drv-top">
        <button class="drv-btn" data-k="exit" aria-label="${_t('خروج')}">✕</button>
        <div class="drv-title" dir="${document.documentElement.dir}"><b>${L.title}</b><small class="drv-hint"></small></div>
        <button class="drv-btn" data-k="cam" aria-label="${_t('الكاميرا')}">🎥</button>
        <button class="drv-btn" data-k="sound" aria-label="${_t('الصوت')}">${this.sound ? '🔊' : '🔈'}</button>
      </div>
      ${L.map ? '<canvas class="drv-map" width="264" height="264"></canvas>' : ''}
      <div class="drv-side" dir="${document.documentElement.dir}"></div>
      <div class="drv-toast" dir="${document.documentElement.dir}" hidden></div>
      <div class="drv-bottom">
        <div class="drv-left">
          <div class="drv-blinkers"><button class="drv-btn sm" data-k="blinkL" aria-label="${_t('الإشارة اليسرى')}">◀</button><button class="drv-btn sm" data-k="blinkR" aria-label="${_t('الإشارة اليمنى')}">▶</button></div>
          <div class="drv-wheel" aria-label="${_t('الفولان')}">${WHEEL_SVG}</div>
        </div>
        <div class="drv-mid">
          <div class="drv-speed"><b>0</b><small>km/h</small></div>
          <div class="drv-gears"><button data-k="R">R</button><button data-k="D" class="on">D</button></div>
          <button class="drv-btn hb" data-k="hand" aria-label="${_t('فران اليد')}">P</button>
          <span class="drv-engine" hidden>${_t('⛔ المحرك طافي')}</span>
        </div>
        <div class="drv-right">
          <button class="drv-pedal brake" data-p="brake" aria-label="${_t('الفران')}"><i></i>${_t('فران')}</button>
          <button class="drv-pedal gas" data-p="gas" aria-label="${_t('الغاز')}"><i></i>${_t('غاز')}</button>
        </div>
      </div>
      <div class="drv-card" dir="${document.documentElement.dir}" hidden></div>`;
    this.stage.appendChild(el);
    this.hud = el;
    const q = (s) => el.querySelector(s);
    this.ui = { hint: q('.drv-hint'), speed: q('.drv-speed b'), toast: q('.drv-toast'), card: q('.drv-card'), side: q('.drv-side'),
      wheel: q('.drv-wheel'), gears: el.querySelectorAll('.drv-gears button'), hand: q('.hb'), engine: q('.drv-engine'),
      bl: q('[data-k=blinkL]'), br: q('[data-k=blinkR]'), map: q('.drv-map') };

    // buttons
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k;
      if (k === 'exit') this.opts.onExit();
      else if (k === 'cam') { this.camMode = this.camMode === 'chase' ? 'top' : this.camMode === 'top' ? 'driver' : 'chase'; this.toast({ chase: _t('كاميرا من اللور'), top: _t('كاميرا من الفوق'), driver: _t('كاميرا السائق') }[this.camMode]); }
      else if (k === 'sound') { this.sound = !this.sound; localStorage.setItem('permis.drive.sound', this.sound ? '1' : '0'); b.textContent = this.sound ? '🔊' : '🔈'; if (!this.sound) this.audioStop(); else this.audioStart(); }
      else if (k === 'R' || k === 'D') this.setGear(k);
      else if (k === 'hand') this.setHand(!this.car.hand);
      else if (k === 'blinkL') this.setBlink(this.car.blink === -1 ? 0 : -1);
      else if (k === 'blinkR') this.setBlink(this.car.blink === 1 ? 0 : 1);
      else if (k === 'start') this.begin();
      else if (k === 'retry') { this.reset(); this.begin(); }
      else if (k === 'tips') this.showIntro();
      else if (k === 'close-card') this.hideCard();
      else if (this.level.onAction) this.level.onAction(this, k, b.dataset.id);
    });
    // pedals (hold)
    const press = (p, v) => { this.input[p] = v; el.querySelector(`[data-p=${p}]`).classList.toggle('on', !!v); };
    el.querySelectorAll('[data-p]').forEach((b) => {
      const p = b.dataset.p;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); press(p, 1); this.audioStart(); });
      const up = () => press(p, 0);
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    });
    // steering wheel: rotate with the finger; it stays where you leave it (like a real wheel), double tap = centre
    const W = this.ui.wheel; let last = null, lastTap = 0;
    const ang = (e) => { const r = W.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
    W.addEventListener('pointerdown', (e) => {
      e.preventDefault(); W.setPointerCapture(e.pointerId); last = ang(e); this.input.wheelHeld = true;
      const now = performance.now(); if (now - lastTap < 300) this.input.wheel = 0; lastTap = now;
    });
    W.addEventListener('pointermove', (e) => {
      if (last == null) return;
      const a = ang(e); const d = wrap(a - last); last = a;
      this.input.wheel = clamp(this.input.wheel + d / (1.5 * Math.PI), -1, 1);   // 1.5 turns each side, like a real car
    });
    const rel = () => { last = null; this.input.wheelHeld = false; };
    W.addEventListener('pointerup', rel); W.addEventListener('pointercancel', rel);
    // keyboard
    this.onKey = (e) => {
      const down = e.type === 'keydown';
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (down) this.audioStart();
      if (k === 'arrowup' || k === 'w') press('gas', down ? 1 : 0);
      else if (k === 'arrowdown' || k === 's' || k === ' ') press('brake', down ? 1 : 0);
      else if (k === 'arrowleft' || k === 'a' || k === 'arrowright' || k === 'd') { if (down) this.input.keys.add(k); else this.input.keys.delete(k); }
      else if (down && !e.repeat) {
        if (k === 'r') this.setGear(this.car.gear === 'R' ? 'D' : 'R');
        else if (k === 'h' || k === 'p') this.setHand(!this.car.hand);
        else if (k === 'q') this.setBlink(this.car.blink === -1 ? 0 : -1);
        else if (k === 'e') this.setBlink(this.car.blink === 1 ? 0 : 1);
        else if (k === 'c') el.querySelector('[data-k=cam]').click();
        else if (k === 'x') this.input.wheel = 0;
        else if (k === 'enter' && !this.ui.card.hidden) this.ui.card.querySelector('.primary')?.click();
      }
    };
    addEventListener('keydown', this.onKey); addEventListener('keyup', this.onKey);
  }

  /* ---------- level lifecycle ---------- */
  reset() {
    Object.assign(this.car, { v: 0, steer: 0, gear: 'D', hand: false, engine: true, blink: 0, gearChanges: 0, dist: 0 });
    this.input.wheel = 0; this.warnings = []; this.time = 0; this.done = false; this.running = false;
    this.clearHighlights();
    this.level.reset(this);
    this.syncGearUi(); this.setHand(this.car.hand, true); this.setBlink(0, true);
    this.ui.engine.hidden = true;
    this.placeCar(true);
    this.showIntro();
  }
  showIntro() {
    const L = this.level;
    this.card(`
      <h3>${L.title}</h3>${L.fr ? `<p class="fr">${L.fr}</p>` : ''}
      <p class="goal">🎯 ${L.goal}</p>
      ${L.tips?.length ? `<ol class="tips">${L.tips.map((t) => `<li>${t}</li>`).join('')}</ol>` : ''}
      <p class="keys">${_t('الفولان: دورو بصبعك (2 ضربات = الوسط) · الكلافيي: ← → فولان، ↑ غاز، ↓ فران، R لور، P فران اليد، Q/E الإشارات، C الكاميرا')}</p>
      <div class="row"><button class="primary" data-k="start">${_t('بدا')}</button></div>`);
  }
  begin() { this.hideCard(); this.running = true; this.audioStart(); this.level.start?.(this); }
  card(html) { this.ui.card.innerHTML = html; this.ui.card.hidden = false; }
  hideCard() { this.ui.card.hidden = true; }

  fail(title, why, tip) {
    if (this.done) return;
    this.done = true; this.running = false;
    this.car.v = 0; this.car.engine = false; this.ui.engine.hidden = false; this.audioStop();
    this.shake = 0.35;
    this.card(`<div class="stall">⛔</div><h3>${title}</h3><p>${why}</p>${tip ? `<p class="tip">💡 ${tip}</p>` : ''}
      <div class="row"><button class="primary" data-k="retry">${_t('عاود')}</button><button data-k="tips">${_t('النصائح')}</button><button data-k="exit">${_t('خروج')}</button></div>`);
  }
  success(extra = {}) {
    if (this.done) return;
    this.done = true; this.running = false;
    const stars = clamp(3 - this.warnings.length - (extra.penalty || 0), 1, 3);
    this.opts.onResult?.(this.level.id, stars);
    this.card(`<div class="stars">${'★'.repeat(stars)}<i>${'★'.repeat(3 - stars)}</i></div><h3>${_t('مبروك! {0}', extra.title || _t('نجحتي'))}</h3>
      <p>${_t('⏱ {0} ث · 🔁 {1} تبديل ديال الفيتاس', Math.round(this.time), this.car.gearChanges)}</p>
      ${this.warnings.length ? `<ul class="warns">${this.warnings.map((w) => `<li>⚠️ ${w}</li>`).join('')}</ul>` : `<p class="tip">${_t('✓ بلا حتى غلطة')}</p>`}
      ${extra.note ? `<p class="tip">💡 ${extra.note}</p>` : ''}
      <div class="row"><button class="primary" data-k="retry">${_t('عاود')}</button><button data-k="exit">${_t('رجع')}</button></div>`);
  }
  warn(key, msg) { if (this.warnings.includes(msg)) return; this.warnings.push(msg); this.toast('⚠️ ' + msg, 'warn'); }
  toast(msg, kind = '') {
    const t = this.ui.toast; t.textContent = msg; t.className = 'drv-toast ' + kind; t.hidden = false;
    clearTimeout(this.toastT); this.toastT = setTimeout(() => { t.hidden = true; }, 2600);
  }
  hint(text) { if (this.ui.hint.textContent !== text) this.ui.hint.textContent = text; }

  /* ---------- controls ---------- */
  setGear(g) {
    const c = this.car;
    if (c.gear === g) return;
    if (Math.abs(c.v) > 0.3) { this.toast(_t('وقف الطوموبيل عاد بدل الفيتاس')); return; }
    c.gear = g; if (this.running) c.gearChanges++;
    this.syncGearUi(); this.level.onGear?.(this, g);
  }
  syncGearUi() { this.ui.gears.forEach((b) => b.classList.toggle('on', b.dataset.k === this.car.gear)); }
  setHand(on, silent) { this.car.hand = on; this.ui.hand.classList.toggle('on', on); if (!silent) this.level.onHand?.(this, on); }
  setBlink(d, silent) {
    this.car.blink = d; this.ui.bl.classList.toggle('on', d === -1); this.ui.br.classList.toggle('on', d === 1);
    if (!silent) this.level.onBlink?.(this, d);
  }

  /* ---------- physics ---------- */
  step(dt) {
    const c = this.car, I = this.input;
    // keyboard steering moves the wheel; the wheel returns a bit by itself when rolling forward (caster)
    const kd = (I.keys.has('arrowright') || I.keys.has('d') ? 1 : 0) - (I.keys.has('arrowleft') || I.keys.has('a') ? 1 : 0);
    if (kd) I.wheel = clamp(I.wheel + kd * dt * 1.4, -1, 1);
    else if (!I.wheelHeld && c.v > 0.5) I.wheel -= I.wheel * Math.min(1, dt * c.v * (this.level.caster ?? 0.25));
    const target = I.wheel * CAR.maxSteer;
    c.steer += clamp(target - c.steer, -2.4 * dt, 2.4 * dt);

    const maxV = this.level.maxSpeed || 4.5, maxR = 2.6;
    const f = fwd(c.th);
    // slope along the heading
    const y0 = this.ground(c.p[0], c.p[1]), y1 = this.ground(c.p[0] + f[0] * 0.5, c.p[1] + f[1] * 0.5);
    const slope = (y1 - y0) / 0.5;
    let a = -G * slope / Math.sqrt(1 + slope * slope);
    if (c.engine && this.running) {
      if (c.gear === 'D') a += I.gas * (c.v < maxV ? 3.0 : 0);
      else a -= I.gas * (c.v > -maxR ? 2.2 : 0);
      // no idle creep: like a manual car, it only moves with gas (or rolls with the slope)
    }
    a -= Math.sign(c.v) * (0.3 + 0.02 * c.v * c.v);
    let v = c.v + a * dt;
    const brake = (this.running ? I.brake * 7.5 : 9) + (c.hand ? 6 : 0);
    if (brake) {
      const nv = Math.abs(v) - brake * dt;
      v = nv <= 0 ? 0 : Math.sign(v) * nv;
      if (v === 0 && Math.abs(a) < brake) v = 0;
    }
    if (Math.abs(v) < 0.02 && Math.abs(a) < 0.35) v = 0;
    c.v = v;

    const prev = { p: c.p.slice(), th: c.th };
    c.th = wrap(c.th - (c.v / CAR.L) * Math.tan(c.steer) * dt);
    const f2 = fwd(c.th);
    c.p[0] += f2[0] * c.v * dt; c.p[1] += f2[1] * c.v * dt;
    c.dist += Math.abs(c.v) * dt;

    const hit = this.collide();
    if (hit) {
      c.p = prev.p; c.th = prev.th; const speed = Math.abs(c.v); c.v = 0;
      this.level.onHit ? this.level.onHit(this, hit, speed) : this.toast(hit.msg || _t('ضربتي!'));
    }
  }
  carBox(pad = 0) {
    const c = this.car, f = fwd(c.th);
    return obb(c.p[0] + f[0] * CAR.centerOff, c.p[1] + f[1] * CAR.centerOff, c.th, CAR.length / 2 + pad, CAR.width / 2 + pad);
  }
  collide() {
    const A = this.carBox();
    for (const o of this.obstacles) {
      if (o.circle ? overlapCircle(A, o.x, o.z, o.r) : overlapOBB(A, o.box)) return o;
    }
    return null;
  }

  /* ---------- world building API ---------- */
  add(o) { this.scene.add(o); return o; }
  box(x, y, z, sx, sy, sz, color, rot = 0, o = {}) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), o.material || mat(color, o.mat || {}));
    m.position.set(x, y, z); m.rotation.y = rot; m.castShadow = o.shadow !== false; m.receiveShadow = true; this.scene.add(m);
    if (o.solid) this.obstacles.push({ box: obb(x, z, rot, sz / 2, sx / 2), msg: o.msg, tag: o.tag });
    return m;
  }
  solid(x, z, rot, len, wid, tag, msg) { this.obstacles.push({ box: obb(x, z, rot, len / 2, wid / 2), tag, msg }); }
  plane(x, z, w, l, color, { y = 0.01, rot = 0, map = null, repeat = null } = {}) {
    // with a texture the colour already lives in the map (multiplying both would make it almost black)
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : color, map, roughness: 0.95 }));
    if (map && repeat) { map.repeat.set(...repeat); }
    m.rotation.x = -Math.PI / 2; m.rotation.z = rot; m.position.set(x, y, z); m.receiveShadow = true; this.scene.add(m); return m;
  }
  paint(x1, z1, x2, z2, w = 0.15, color = '#ffffff', dash = 0) {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), rot = Math.atan2(dx, dz);
    const m = mat(color, { roughness: 0.8 });
    if (!dash) { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, len), m); p.rotation.set(-Math.PI / 2, 0, rot); p.position.set((x1 + x2) / 2, 0.015, (z1 + z2) / 2); this.scene.add(p); return; }
    const n = Math.floor(len / (dash * 2));
    const geo = new THREE.PlaneGeometry(w, dash);
    const im = new THREE.InstancedMesh(geo, m, n); const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const t = (i * 2 * dash + dash / 2) / len;
      o.position.set(x1 + dx * t, 0.015, z1 + dz * t); o.rotation.set(-Math.PI / 2, 0, rot); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
    }
    this.scene.add(im);
  }
  curb(x, z, len, wid, rot = 0, msg = _t('طلعتي على الطروطوار')) {
    this.box(x, 0.08, z, wid, 0.16, len, '#c8c3b8', rot);
    this.solid(x, z, rot, len, wid, 'curb', msg);
  }
  cone(x, z) {
    if (!this.coneGeo) { this.coneGeo = new THREE.ConeGeometry(0.2, 0.6, 12); this.coneGeo.translate(0, 0.3, 0); }
    const m = new THREE.Mesh(this.coneGeo, mat('#ff6b1a', { roughness: 0.6 })); m.castShadow = true;
    m.position.set(x, 0, z); this.scene.add(m);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.1, 12), mat('#ffffff')); band.position.set(x, 0.32, z); this.scene.add(band);
    const o = { circle: true, x, z, r: 0.2, tag: 'cone', msg: _t('ضربتي القمع'), mesh: m };
    this.obstacles.push(o); return o;
  }
  parked(x, z, rot = 0, color = '#868e96', opt = {}) {
    const m = makeCarMesh(color, opt); m.group.position.set(x, 0, z); m.group.rotation.y = rot; this.scene.add(m.group);
    this.solid(x, z, rot, CAR.length, CAR.width, 'car', _t('ضربتي طوموبيل'));
    return m.group;
  }
  tree(x, z, s = 1) {
    if (!this.treeGeo) {
      this.treeGeo = [new THREE.CylinderGeometry(0.12, 0.18, 1.6, 6), new THREE.IcosahedronGeometry(1.2, 0)];
      this.treeGeo[0].translate(0, 0.8, 0); this.treeGeo[1].translate(0, 2.3, 0);
    }
    const g = new THREE.Group();
    const t0 = new THREE.Mesh(this.treeGeo[0], mat('#7a5230')), t1 = new THREE.Mesh(this.treeGeo[1], mat(['#3f8f45', '#4c9a3f', '#2f7d3a'][Math.floor(Math.random() * 3)], { flatShading: true, roughness: 0.9 }));
    t0.castShadow = t1.castShadow = true; g.add(t0); g.add(t1);
    g.position.set(x, 0, z); g.scale.setScalar(s); g.rotation.y = Math.random() * 6; this.scene.add(g);
    return g;
  }
  // A road sign on its post. face = direction the sign looks at (it faces drivers coming from that side).
  sign(id, x, z, face, { panel = null, src = null, tex = null, size = 0.75, h = 2.2, label = '' } = {}) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = face;
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, h, 8).translate(0, h / 2, 0), mat('#9aa3ad', { metalness: 0.6 })));
    const front = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex || signTexture(src || `assets/signs/${id}.svg`), transparent: true, alphaTest: 0.1 }));
    front.position.set(0, h, 0.03); g.add(front);
    const back = new THREE.Mesh(new THREE.CircleGeometry(size * 0.47, 24), mat('#7c858f', { metalness: 0.5 }));
    back.rotation.y = Math.PI; back.position.set(0, h, 0.02); g.add(back);
    if (panel) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.8, size * 0.4), new THREE.MeshBasicMaterial({ map: panelTexture(panel) }));
      p.position.set(0, h - size * 0.5 - 0.12, 0.03); g.add(p);
    }
    this.scene.add(g);
    const rec = { id, x, z, face, panel, group: g, label, top: h + size / 2 };
    (this.signs || (this.signs = [])).push(rec);
    return rec;
  }
  // pulsing ring + bouncing arrow above a point (to show where a sign or a place is)
  highlight(x, z, { color = '#ffd43b', y = 3.4, ttl = 0 } = {}) {
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring);
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.7, 4), new THREE.MeshBasicMaterial({ color }));
    arrow.rotation.x = Math.PI; arrow.position.y = y; g.add(arrow);
    this.scene.add(g);
    const h = { g, ring, arrow, y, t: 0, ttl, x, z, color, remove: () => { this.scene.remove(g); this.highlights = this.highlights.filter((k) => k !== h); } };
    this.highlights.push(h);
    return h;
  }
  clearHighlights() { [...this.highlights].forEach((h) => h.remove()); }

  /* ---------- per frame ---------- */
  placeCar(snap) {
    const c = this.car, m = this.carMesh, f = fwd(c.th);
    const cx = c.p[0] + f[0] * CAR.centerOff, cz = c.p[1] + f[1] * CAR.centerOff;
    const yr = this.ground(c.p[0], c.p[1]), yf = this.ground(c.p[0] + f[0] * CAR.L, c.p[1] + f[1] * CAR.L);
    m.group.position.set(cx, (yr + yf) / 2, cz);
    m.group.rotation.y = c.th; m.group.rotation.x = -Math.atan2(yf - yr, CAR.L);
    m.front.forEach((p) => { p.rotation.y = -c.steer; });
    const spin = (c.v / 0.33) * (this.dtLast || 0);
    m.wheels.forEach((w) => { w.rotation.x += spin; });
    const braking = this.input.brake > 0 && this.running;
    m.tail.forEach((t) => { t.material.emissiveIntensity = braking ? 2.4 : 0.35; });
    m.rev.forEach((t) => { t.material.emissiveIntensity = c.gear === 'R' ? 2 : 0; });
    const on = Math.floor(this.time * 2.6) % 2 === 0;
    m.blinkL.forEach((t) => { t.material.emissiveIntensity = c.blink === -1 && on ? 2.6 : 0; });
    m.blinkR.forEach((t) => { t.material.emissiveIntensity = c.blink === 1 && on ? 2.6 : 0; });
    if (c.blink && on !== this.blinkOn) { this.blinkOn = on; this.tick(); }
    this.updateCamera(snap);
  }
  updateCamera(snap) {
    const c = this.car, f = fwd(c.th), m = this.carMesh.group.position;
    this.sun.position.set(m.x - 28, m.y + 40, m.z - 30); this.sun.target.position.copy(m); this.sky.position.copy(m);
    let pos, look;
    if (this.camMode === 'top') { pos = new THREE.Vector3(m.x - f[0] * 2, m.y + 17, m.z - f[1] * 2); look = new THREE.Vector3(m.x + f[0] * 0.5, m.y, m.z + f[1] * 0.5); }
    else if (this.camMode === 'driver') { pos = new THREE.Vector3(m.x + f[0] * 0.2 + rgt(c.th)[0] * -0.35, m.y + 1.25, m.z + f[1] * 0.2 + rgt(c.th)[1] * -0.35); look = new THREE.Vector3(m.x + f[0] * 10, m.y + 0.9, m.z + f[1] * 10); }
    else { const d = this.level.chase || [7.2, 3.3]; pos = new THREE.Vector3(m.x - f[0] * d[0], m.y + d[1], m.z - f[1] * d[0]); look = new THREE.Vector3(m.x + f[0] * 2.2, m.y + 0.8, m.z + f[1] * 2.2); }
    const k = snap || this.camMode === 'driver' ? 1 : 1 - Math.exp(-(this.dtLast || 0.016) * 4.5);
    this.camPos.lerp(pos, k); this.camLook.lerp(look, k);
    this.camera.position.copy(this.camPos);
    if (this.camMode === 'top') this.camera.up.set(f[0], 0, f[1]); else this.camera.up.set(0, 1, 0);
    if (this.shake > 0) { this.camera.position.x += (Math.random() - 0.5) * this.shake; this.camera.position.y += (Math.random() - 0.5) * this.shake; this.shake -= this.dtLast; }
    this.camera.lookAt(this.camLook);
  }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) { this.last = now; return; }
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; this.dtLast = dt;
    if (this.running) {
      this.time += dt;
      const n = 3; for (let i = 0; i < n; i++) this.step(dt / n);
      this.level.update?.(this, dt);
    } else if (!this.done) this.step(dt);
    for (const u of this.updaters) u(dt, this);
    for (const h of this.highlights) {
      h.t += dt; h.arrow.position.y = h.y + Math.sin(h.t * 4) * 0.25; h.arrow.rotation.y += dt * 2;
      const s = 1 + (h.t % 1.2) * 0.8; h.ring.scale.setScalar(s); h.ring.material.opacity = 0.9 - (h.t % 1.2) / 1.4;
      if (h.ttl && h.t > h.ttl) h.remove();
    }
    this.placeCar(false);
    this.ui.speed.textContent = Math.round(Math.abs(this.car.v) * 3.6);
    this.audioUpdate();
    this.drawMap();
    this.renderer.render(this.scene, this.camera);
  }

  /* ---------- minimap (heading-up) ---------- */
  buildMap() {
    const M = this.level.map; if (!M || !this.ui.map) return;
    const s = M.scale || 2; const [x0, x1, z0, z1] = M.bounds;
    const c = document.createElement('canvas'); c.width = (x1 - x0) * s; c.height = (z1 - z0) * s;
    const g = c.getContext('2d');
    this.mapTf = { s, x1, z1, toMap: (x, z) => [(x1 - x) * s, (z1 - z) * s] };
    M.draw(g, this.mapTf, this);
    this.mapBase = c;
  }
  drawMap() {
    if (!this.mapBase) return;
    const cv = this.ui.map, g = cv.getContext('2d'), W = cv.width, H = cv.height, c = this.car, tf = this.mapTf;
    const zoom = 1.6;
    g.save(); g.clearRect(0, 0, W, H);
    g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#cfe0c3'; g.fillRect(0, 0, W, H);
    const [mx, my] = tf.toMap(c.p[0], c.p[1]);
    g.translate(W / 2, H / 2 + 30); g.rotate(c.th); g.scale(zoom, zoom); g.translate(-mx, -my);
    g.drawImage(this.mapBase, 0, 0);
    this.level.map.overlay?.(g, tf, this);
    for (const h of this.highlights) {
      const [hx, hy] = tf.toMap(h.x, h.z);
      g.fillStyle = h.color; g.strokeStyle = '#000'; g.lineWidth = 2 / zoom;
      g.beginPath(); g.arc(hx, hy, (6 + Math.sin(h.t * 5) * 2) / zoom, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.restore();
    // our car, always in the middle, pointing up
    g.save(); g.translate(W / 2, H / 2 + 30);
    g.fillStyle = '#2448b8'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // target direction when it's off the map
    const T = this.level.target?.(this);
    if (T) {
      const dx = T.x - c.p[0], dz = T.z - c.p[1], dist = Math.hypot(dx, dz);
      const [tx, ty] = tf.toMap(T.x, T.z);
      const rx = (tx - mx), ry = (ty - my);
      const a = Math.atan2(ry, rx) + c.th;
      const r = W / 2 - 14;
      if (dist * tf.s * zoom > r) {
        g.save(); g.translate(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r); g.rotate(a + Math.PI / 2);
        g.fillStyle = '#ffd43b'; g.strokeStyle = '#000'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, -12); g.lineTo(9, 6); g.lineTo(-9, 6); g.closePath(); g.fill(); g.stroke(); g.restore();
      }
    }
  }

  /* ---------- sound (WebAudio, no files) ---------- */
  audioStart() {
    if (!this.sound || this.ac || !this.car.engine) return;
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const o1 = ac.createOscillator(), o2 = ac.createOscillator(), f = ac.createBiquadFilter(), gn = ac.createGain();
      o1.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 420; gn.gain.value = 0.0;
      o1.connect(f); o2.connect(f); f.connect(gn); gn.connect(ac.destination); o1.start(); o2.start();
      this.ac = ac; this.eng = { o1, o2, gn, f };
    } catch (e) { /* no audio */ }
  }
  audioUpdate() {
    if (!this.eng) return;
    const c = this.car, t = this.ac.currentTime;
    const rpm = 0.25 + Math.min(1, Math.abs(c.v) / 8) * 0.6 + this.input.gas * 0.25;
    this.eng.o1.frequency.setTargetAtTime(32 + rpm * 70, t, 0.08);
    this.eng.o2.frequency.setTargetAtTime(64 + rpm * 140, t, 0.08);
    this.eng.gn.gain.setTargetAtTime(c.engine && this.sound ? 0.035 + this.input.gas * 0.03 : 0, t, 0.1);
  }
  tick() {
    if (!this.ac || !this.sound) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain(), t = this.ac.currentTime;
    o.frequency.value = this.blinkOn ? 1300 : 900; g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(this.ac.destination); o.start(t); o.stop(t + 0.06);
  }
  audioStop() { if (this.ac) { try { this.ac.close(); } catch (e) {} this.ac = null; this.eng = null; } }

  destroy() {
    cancelAnimationFrame(this.raf);
    removeEventListener('keydown', this.onKey); removeEventListener('keyup', this.onKey);
    this.ro.disconnect(); this.audioStop(); clearTimeout(this.toastT);
    this.scene.traverse((o) => { o.geometry?.dispose?.(); });
    this.scene.environment?.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
    this.stage.innerHTML = '';
  }
}

export { THREE, mat, fwd, rgt };
