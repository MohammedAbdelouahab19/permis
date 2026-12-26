/* Free drive in a small city (المدينة): 4×4 road grid, real signs, a traffic light, a stop, a one-way street,
 * a school zone with a zebra, parking / no-parking / no-stopping zones, hospital, bus stop, taxis, a dead end,
 * a kasbah (tourist site) and works. When the driver breaks a rule we stop and explain the sign behind it
 * (where it starts, where it ends) and show both signs in 3D and on the minimap. A sign finder guides to any sign.
 */
import { THREE, mat, noiseTexture, textSignTexture, makeCarMesh, obb, CAR, DEG, fwd } from './engine.js?v=40';

const R = [0, 70, 140, 210];          // road centre lines (both axes)
const HALF = 5;                       // half road width
const SIDE = 6.5;                     // sign distance from the road centre (on the pavement)
const DIR = { N: 0, E: Math.PI / 2, S: Math.PI, W: -Math.PI / 2 };
// point on the pavement, on the right of a driver going `dir` on the road whose centre is `c`
const roadside = (dir, c, along) => ({ E: [along, c + SIDE], W: [along, c - SIDE], N: [c - SIDE, along], S: [c + SIDE, along] }[dir]);
const KASBAH = { x: 175, z: 175 };

const TXT = {
  tourist: { name: _t('موقع سياحي'), desc: _t('لوحة بنية كتبين ليك موقع سياحي ولا ثقافي قريب (قصبة، مونيمون…).'), do: [_t('تبع الاتجاه ديال اللوحة.'), _t('نقص السرعة حدا الموقع: بزاف ديال الراجلين.')] },
};

export function makeCity(opts) {
  const SIGNS = opts.signs, GUIDE = opts.guide || { signs: {} };
  const signInfo = (id) => SIGNS.signs.find((s) => s.id === id) || TXT[id] || { name: id, desc: '' };
  let L;      // lesson panel element
  const seen = new Map();
  const st = { light: 0, ai: [], peds: [], stopMin: {}, inBox: null, lastFront: null, speedT: 0, wrongT: 0, target: null, still: 0, lessonOpen: false };

  /* ---------- helpers ---------- */
  const signAt = (w, id, dir, c, along, o = {}) => { const [x, z] = roadside(dir, c, along); return w.sign(id, x, z, DIR[dir] + Math.PI, o); };
  const person = (w, color) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.1, 10), mat(color)); body.position.y = 0.95; body.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8), mat('#c68b59')); head.position.y = 1.68; head.castShadow = true;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.45, 0.2), mat('#2b3447')); legs.position.y = 0.22;
    g.add(body, head, legs); w.add(g); return g;
  };

  function lesson(w, key, { title, text, signs = [], hl = [], kind = 'bad', cool = 25 }) {
    const now = w.time;
    if (seen.has(key) && now - seen.get(key) < cool) return;
    seen.set(key, now);
    w.clearHighlights();
    hl.forEach((s) => w.highlight(s.x, s.z, { color: kind === 'ok' ? '#2fe06b' : '#ffd43b', y: (s.top || 2.6) + 1, ttl: 14 }));
    L.innerHTML = `
      <div class="les-head ${kind}"><b>${kind === 'ok' ? '✓' : '✋'} ${title}</b><button data-k="les-close" aria-label="${_t('سد')}">✕</button></div>
      ${signs.length ? `<div class="les-signs">${signs.map((s) => `<figure>
        ${s.tex ? `<span class="les-tex">${s.tex}</span>` : `<img src="assets/signs/${s.id}.svg" alt="">`}
        ${s.panel ? `<i class="les-panel">${s.panel === 'start' ? '↑' : s.panel === 'end' ? '↓' : '↕'}</i>` : ''}
        <figcaption>${s.cap || signInfo(s.id).name}</figcaption></figure>`).join('')}</div>` : ''}
      <p>${text}</p>
      ${hl.length ? `<small class="les-foot">${_t('🟡 العلامات باينين فالطريق وفالخريطة')}</small>` : ''}`;
    L.hidden = false; L.classList.remove('pop'); void L.offsetWidth; L.classList.add('pop');
  }
  const billboard = (w, tex, wd, ht, x, y, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(wd, ht), new THREE.MeshBasicMaterial({ map: tex })); m.position.set(x, y, z); m.rotation.y = ry; w.add(m); return m; };
  const signRec = (w, id, n = 0) => w.signs.filter((s) => s.id === id)[n];

  /* ---------- the level object ---------- */
  return {
    id: 'city', title: _t('سوق فالمدينة'), fr: 'Conduite en ville',
    goal: _t('سوق بحرية واحترم العلامات. إلا درتي شي غلطة غادي نوقفوك ونشرحو ليك العلامة. 🔎 كتقلب على أي علامة.'),
    tips: [
      _t('سوق ديما على اليمين ديال الطريق.'),
      _t('السرعة فالمدينة: 60 كلم/س، وقرب المدرسة: 30 كلم/س.'),
      _t('جرب توقف فشي بلاصة (ضغط على الفران حتى توقف) وشوف واش مسموح.'),
      _t('الضو، "قف"، الاتجاه الممنوع، ممر الراجلين… كلشي كيتراقب.'),
      _t('ضغط على 🔎 باش تختار علامة وتمشي ليها، والخريطة كتوريك الطريق.'),
    ],
    maxSpeed: 19.5, caster: 1.1, chase: [8.2, 3.5],
    map: {
      bounds: [-15, 225, -15, 225], scale: 2,
      draw(g, tf) {
        const r = (x0, z0, x1, z1, c) => { const [a, b] = tf.toMap(x1, z1), [c2, d] = tf.toMap(x0, z0); g.fillStyle = c; g.fillRect(a, b, c2 - a, d - b); };
        r(-15, -15, 225, 225, '#a9c98c');
        r(-HALF - 3, -HALF - 3, 210 + HALF + 3, 210 + HALF + 3, '#d9d4c7');
        R.forEach((c) => { r(c - HALF, -HALF - 3, c + HALF, 210 + HALF + 3, '#6b7280'); r(-HALF - 3, c - HALF, 210 + HALF + 3, c + HALF, '#6b7280'); });
        r(100, 145, 110, 185, '#6b7280');
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const x0 = R[i] + HALF + 3, z0 = R[j] + HALF + 3;
          r(x0, z0, x0 + 54, z0 + 54, '#c9c2b2');
        }
        r(100, 145, 110, 185, '#6b7280');
        r(15, 70, 55, 75, 'rgba(224,49,49,.45)'); r(150, 70, 200, 75, 'rgba(224,49,49,.6)');
        r(84, 70, 130, 75, 'rgba(36,72,184,.45)'); r(-5, 96, 0, 112, 'rgba(250,176,5,.6)');
        r(5, 135, 60, 145, 'rgba(250,176,5,.35)');
        const icon = (x, z, t) => { const [a, b] = tf.toMap(x, z); g.font = 'bold 22px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, a, b); };
        icon(35, 35, '🏥'); icon(30, 172, '🏫'); icon(KASBAH.x, KASBAH.z, '🏰'); icon(-10, 104, '🚌'); icon(105, 192, '⛔');
      },
      overlay(g, tf) {
        // traffic light state + other cars
        const ns = st.lightNS, ew = st.lightEW;
        const dot = (x, z, c) => { const [a, b] = tf.toMap(x, z); g.fillStyle = c; g.beginPath(); g.arc(a, b, 3.5, 0, 7); g.fill(); };
        const col = (s) => (s === 'g' ? '#2fe06b' : s === 'a' ? '#ffb020' : '#ff3b3b');
        dot(67.5, 62, col(ns)); dot(72.5, 78, col(ns)); dot(62, 72.5, col(ew)); dot(78, 67.5, col(ew));
        st.ai.forEach((a) => { const [x, y] = tf.toMap(a.x, a.z); g.fillStyle = '#495057'; g.fillRect(x - 3, y - 3, 6, 6); });
      },
    },
    target: () => st.target,

    build(w) {
      /* ground, roads, pavements */
      w.plane(105, 105, 700, 700, '#7aa357', { y: -0.02, map: noiseTexture('grass', '#7aa357', 26, 256), repeat: [70, 70] });
      w.plane(105, 105, 236, 236, '#555b69', { y: 0.0, map: noiseTexture('asphalt2', '#555b69', 18, 256), repeat: [40, 40] });
      // outer pavement ring = city limits
      const kerb = '#cfc9bc';
      w.box(105, 0.1, -9.5, 240, 0.2, 9, kerb, 0, { solid: true, msg: _t('طلعتي على الطروطوار'), shadow: false });
      w.box(105, 0.1, 219.5, 240, 0.2, 9, kerb, 0, { solid: true, msg: _t('طلعتي على الطروطوار'), shadow: false });
      w.box(-9.5, 0.1, 105, 9, 0.2, 230, kerb, 0, { solid: true, msg: _t('طلعتي على الطروطوار'), shadow: false });
      w.box(219.5, 0.1, 105, 9, 0.2, 230, kerb, 0, { solid: true, msg: _t('طلعتي على الطروطوار'), shadow: false });
      // blocks (pavement + buildings); block (1,2) has a dead-end street cut in it
      const blockRects = [];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const x0 = R[i] + HALF, z0 = R[j] + HALF, s = 60;
        if (i === 1 && j === 2) {
          blockRects.push([x0, z0, 100 - x0, s], [110, z0, x0 + s - 110, s], [100, 185, 10, z0 + s - 185]);
        } else blockRects.push([x0, z0, s, s]);
      }
      blockRects.forEach(([x, z, sx, sz]) => {
        w.box(x + sx / 2, 0.08, z + sz / 2, sx, 0.16, sz, kerb, 0, { shadow: false });
        w.solid(x + sx / 2, z + sz / 2, 0, sz, sx, 'curb', _t('طلعتي على الطروطوار'));
      });
      w.box(105, 0.6, 185.6, 10, 1.2, 0.4, '#e03131');
      for (let k = 0; k < 5; k++) w.box(101 + k * 2, 0.6, 185.35, 1, 1.21, 0.42, '#ffffff');

      /* buildings: instanced boxes with a window texture, 4 heights */
      const win = (h) => {
        const t = new THREE.CanvasTexture((() => {
          const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
          g.fillStyle = '#8fa3bb';
          for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) g.fillRect(8 + x * 30, 10 + y * 30, 18, 18);
          return c;
        })());
        t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, h / 12); return t;
      };
      const HEIGHTS = [9, 12, 15, 21], COLORS = ['#f2ece0', '#ead7b8', '#e0c39b', '#f6f1ea', '#d9b48f', '#e8e1d3'];
      const lots = HEIGHTS.map(() => []);
      const rnd = (n) => ((Math.sin(n * 127.1) * 43758.5453) % 1 + 1) % 1;
      let n = 0;
      // blocks with a landmark keep only some building rows: hospital (0,0), school (0,2), kasbah (2,2), dead end (1,2)
      const ROWS = { '0,0': [1, 2], '0,2': [1], '2,2': [], '1,2': [1, 2, 3] };
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const x0 = R[i] + HALF + 3, z0 = R[j] + HALF + 3, S = 54;
        for (let k = 0; k < 4; k++) for (const side of [0, 1, 2, 3]) {
          const rows = ROWS[i + ',' + j]; if (rows && !rows.includes(side)) continue;
          const t = (k + 0.5) / 4, d = 11;
          const pos = [[x0 + S * t, z0 + d / 2], [x0 + S * t, z0 + S - d / 2], [x0 + d / 2, z0 + S * t], [x0 + S - d / 2, z0 + S * t]][side];
          if (i === 1 && j === 2 && Math.abs(pos[0] - 105) < 9) continue;
          lots[Math.floor(rnd(++n) * 4)].push({ x: pos[0], z: pos[1], c: COLORS[Math.floor(rnd(n + 9) * COLORS.length)] });
        }
      }
      lots.forEach((list, hi) => {
        const h = HEIGHTS[hi];
        const im = new THREE.InstancedMesh(new THREE.BoxGeometry(12.5, h, 11), new THREE.MeshStandardMaterial({ map: win(h), roughness: 0.85 }), list.length);
        const o = new THREE.Object3D(), col = new THREE.Color();
        list.forEach((b, k) => { o.position.set(b.x, h / 2 + 0.16, b.z); o.updateMatrix(); im.setMatrixAt(k, o.matrix); im.setColorAt(k, col.set(b.c)); });
        im.castShadow = true; im.receiveShadow = true; w.add(im);
      });

      /* street trees and lamp posts along pavements */
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const x0 = R[i] + HALF, z0 = R[j] + HALF;
        for (let k = 12; k < 60; k += 16) { w.tree(x0 + k, z0 + 1.6, 0.75); w.tree(x0 + k, z0 + 58.4, 0.75); }
      }

      /* lane markings */
      R.forEach((c) => {
        for (let a = 0; a < 3; a++) {
          const s = R[a] + HALF + 1, e = R[a + 1] - HALF - 1;
          w.paint(s, c, e, c, 0.15, '#ffffff', 2.5);                    // horizontal roads
          if (!(c === 140 && a === 1)) w.paint(c, s, c, e, 0.15, '#ffffff', 2.5);  // vertical (not the one-way)
        }
      });

      /* 1. city entrance: speed 60 */
      signAt(w, 'speed-60', 'E', 0, 24); signAt(w, 'speed-60', 'N', 0, 24);

      /* 2. hospital (block 0,0) + no horn */
      w.box(40, 6, 30, 30, 12, 26, '#f8f9fa');
      w.box(40, 12.6, 30, 10, 1.2, 10, '#e03131');
      billboard(w, textSignTexture('H', { bg: '#1c7ed6', text: _t('سبيطار'), icon: '🏥' }), 6, 6, 55.05, 8, 30, Math.PI / 2);
      signAt(w, 'hospital', 'N', 70, 18); signAt(w, 'no-horn', 'N', 70, 32);

      /* 3. no parking zone (start ↑ / end ↓) on Z=70 eastbound */
      signAt(w, 'no-parking', 'E', 70, 15, { panel: 'start' });
      signAt(w, 'no-parking', 'E', 70, 55, { panel: 'end' });
      w.paint(15, 74.6, 55, 74.6, 0.15, '#ffd43b', 1);

      /* 4. traffic light at (70,70) */
      const lamps = { ns: [], ew: [] };
      const pole = (x, z, face, group) => {
        const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = face;
        g.add(Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.4, 8).translate(0, 1.7, 0), mat('#3b4251')), { castShadow: true }));
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.3), mat('#151922')); box.position.set(0, 3.6, 0); box.castShadow = true; g.add(box);
        const ls = ['#ff2d2d', '#ffb020', '#2fe06b'].map((c, k) => {
          const m = new THREE.Mesh(new THREE.CircleGeometry(0.13, 16), new THREE.MeshStandardMaterial({ color: '#222', emissive: c, emissiveIntensity: 0 }));
          m.position.set(0, 3.95 - k * 0.35, 0.16); g.add(m); return m;
        });
        w.add(g); lamps[group].push(ls);
      };
      pole(63.5, 76.5, DIR.W, 'ew'); pole(76.5, 63.5, DIR.E, 'ew'); pole(63.5, 63.5, DIR.S, 'ns'); pole(76.5, 76.5, DIR.N, 'ns');
      [[63, 70, 63, 75], [77, 65, 77, 70], [65, 63, 70, 63], [70, 77, 75, 77]].forEach(([a, b, c, d]) => w.paint(a, b, c, d, 0.4));
      signAt(w, 'lights', 'N', 70, 46);
      st.lamps = lamps;

      /* 5. parking allowed (P) */
      signAt(w, 'parking', 'E', 70, 82);
      for (let x = 84; x <= 130; x += 5.75) w.paint(x, 72.6, x, 75, 0.12);
      w.paint(84, 72.6, 130, 72.6, 0.12);
      w.parked(95.5, 73.9, DIR.E, '#868e96'); w.parked(118.5, 73.9, DIR.E, '#c92a2a');

      /* 6. crossroads, 7. no stopping zone */
      signAt(w, 'crossroads', 'E', 70, 127);
      signAt(w, 'no-stopping', 'E', 70, 150, { panel: 'start' });
      signAt(w, 'no-stopping', 'E', 70, 200, { panel: 'end' });
      w.paint(150, 74.6, 200, 74.6, 0.15, '#ffd43b', 0.6);

      /* 8. bus stop, 9. taxis (on X=0 northbound) */
      signAt(w, 'bus-stop', 'N', 0, 95);
      w.box(-7.3, 1.3, 104, 1.4, 2.6, 4.5, '#9cc4ff', 0, { mat: { transparent: true, opacity: 0.45 } });
      w.box(-8, 2.65, 104, 2.2, 0.12, 4.8, '#1c7ed6');
      for (let z = 96; z <= 112; z += 2) w.paint(-4.8, z, -0.4, z + 1, 0.15, '#fab005');
      signAt(w, 'taxi', 'N', 0, 36);
      w.parked(-3.9, 42, DIR.N, '#d9480f', { taxi: true }); w.parked(-3.9, 48, DIR.N, '#d9480f', { taxi: true });

      /* 10. school zone on Z=140 (x 5..60) + zebra with a pedestrian */
      w.box(30, 4.5, 172, 44, 9, 20, '#ffd43b');
      w.box(30, 9.4, 172, 46, 0.8, 22, '#e8590c');
      billboard(w, textSignTexture('school', { bg: '#ffffff', fg: '#1d2433', text: _t('مدرسة'), icon: '🏫' }), 4, 4, 30, 6.4, 161.95, Math.PI);
      signAt(w, 'children', 'E', 140, 8); signAt(w, 'bump', 'E', 140, 19); signAt(w, 'crossing', 'E', 140, 36);
      signAt(w, 'children', 'W', 140, 64);
      for (let k = 0; k < 12; k++) w.box(26, 0.06, 135.8 + k * 0.8, 1.6, 0.12, 0.4, k % 2 ? '#ffffff' : '#fab005', 0, { shadow: false });
      for (let k = 0; k < 9; k++) w.paint(38, 135.9 + k * 1.05, 42, 135.9 + k * 1.05, 0.55);
      const ped = person(w, '#e64980'); ped.position.set(40, 0, 132.5);
      st.peds.push({ g: ped, t: 0, from: 132.5, to: 147.5, x: 40, state: 'wait', dir: 1 });

      /* 11. one-way X=140 between Z=70 and Z=140 (northbound) */
      signAt(w, 'one-way', 'N', 140, 80);
      signAt(w, 'no-entry', 'S', 140, 132);
      for (const z of [90, 110, 125]) for (const x of [137.5, 142.5]) w.box(x, 0.02, z, 0.5, 0.02, 2.4, '#ffffff', 0, { shadow: false }), w.box(x, 0.02, z + 1.4, 1.2, 0.02, 0.6, '#ffffff', 0, { shadow: false });

      /* 12. STOP at (140,140) for N/S, priority for E/W; no left turn at (140,70) coming from the south */
      signAt(w, 'stop', 'N', 140, 131); signAt(w, 'stop', 'S', 140, 149);
      w.paint(135, 133, 140, 133, 0.45); w.paint(140, 147, 145, 147, 0.45);
      signAt(w, 'priority-intersection', 'E', 140, 126); signAt(w, 'priority-intersection', 'W', 140, 154);
      signAt(w, 'no-left', 'N', 140, 60);
      signAt(w, 'yield', 'N', 70, 131); signAt(w, 'yield', 'S', 70, 149);
      w.paint(65, 133, 70, 133, 0.3, '#ffffff', 0.4); w.paint(70, 147, 75, 147, 0.3, '#ffffff', 0.4);

      /* 13. dead end */
      signAt(w, 'dead-end', 'E', 140, 97);

      /* 14. kasbah (tourist site) in block (2,2) */
      const ochre = '#c8845a';
      w.box(KASBAH.x, 3.5, KASBAH.z, 34, 7, 34, ochre);
      for (const [dx, dz] of [[-17, -17], [17, -17], [-17, 17], [17, 17]]) {
        w.box(KASBAH.x + dx, 6, KASBAH.z + dz, 6, 12, 6, '#b8714a');
        for (let k = 0; k < 4; k++) w.box(KASBAH.x + dx - 2.2 + (k % 2) * 4.4, 12.5, KASBAH.z + dz - 2.2 + Math.floor(k / 2) * 4.4, 1.2, 1, 1.2, '#b8714a');
      }
      for (let k = 0; k < 9; k++) w.box(KASBAH.x - 16 + k * 4, 7.5, KASBAH.z - 17, 1.4, 1, 1, ochre);
      w.box(KASBAH.x, 2.6, KASBAH.z - 17.1, 5, 5.2, 0.6, '#5c3b24');
      for (const dx of [-24, -12, 12, 24]) {
        const g = new THREE.Group(); g.position.set(KASBAH.x + dx, 0, 152);
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 6, 7).translate(0, 3, 0), mat('#8d6e4c')); trunk.castShadow = true; g.add(trunk);
        for (let k = 0; k < 7; k++) { const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.5, 3.2, 4), mat('#3f8f45', { flatShading: true })); leaf.position.set(Math.cos(k) * 1.2, 6, Math.sin(k) * 1.2); leaf.rotation.set(Math.sin(k) * 1.2, 0, -Math.cos(k) * 1.2); leaf.castShadow = true; g.add(leaf); }
        w.add(g);
      }
      const tour = textSignTexture('tourist', { bg: '#7a4a24', text: _t('موقع سياحي'), icon: '🏰' });
      signAt(w, 'tourist', 'E', 140, 112, { tex: tour, size: 0.95 });
      signAt(w, 'tourist', 'N', 210, 150, { tex: tour, size: 0.95 });

      /* 15. works on Z=210 (eastbound lane) */
      signAt(w, 'works', 'E', 210, 78);
      for (let x = 92; x <= 122; x += 3) w.cone(x, 212.5 - (x === 92 || x === 122 ? 1 : 0));
      const worker = person(w, '#ff922b'); worker.position.set(107, 0, 213.5);

      /* other cars driving around the outer ring */
      const ring = [[2.5, 2.5], [207.5, 2.5], [207.5, 207.5], [2.5, 207.5]];
      const loop = [];
      for (let k = 0; k < 4; k++) {
        const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % 4], len = Math.hypot(bx - ax, bz - az);
        for (let d = 0; d < len; d += 2) loop.push([ax + (bx - ax) * d / len, az + (bz - az) * d / len]);
      }
      const colors = ['#e8e3d9', '#2b8a3e', '#c92a2a'];
      for (let k = 0; k < 3; k++) {
        const m = makeCarMesh(colors[k]); w.add(m.group);
        const a = { m, s: (k * loop.length) / 3 + 7, x: 0, z: 0, th: 0, v: 8, ob: { box: null, tag: 'car', msg: _t('ضربتي طوموبيل') } };
        st.ai.push(a); w.obstacles.push(a.ob);
      }
      st.loop = loop;
      st.ai.forEach((a) => { const [x, z] = loop[Math.floor(a.s) % loop.length]; a.ob.box = obb(x, z, 0, CAR.length / 2, CAR.width / 2); });

      /* side buttons + lesson panel */
      w.ui.side.classList.add('under-map');
      w.ui.side.innerHTML = `<button class="drv-btn" data-k="find" aria-label="${_t('قلب على علامة')}">🔎</button><button class="drv-btn" data-k="horn" aria-label="${_t('المنبه')}">📯</button>`;
      L = document.createElement('div'); L.className = 'drv-lesson'; L.dir = document.documentElement.dir; L.hidden = true; w.hud.appendChild(L);
    },

    reset(w) {
      w.car.p = [-2.5, 12]; w.car.th = 0;
      st.target = null; seen.clear(); if (L) L.hidden = true;
    },

    onHit(w, hit, speed) {
      if (hit.tag === 'cone') w.toast(_t('ضربتي القمع ديال الأشغال: نقص ودوز على الجنب'));
      else if (hit.tag === 'car') w.toast(_t('رد البال! ضربتي طوموبيل'));
      else if (speed > 0.5) w.toast(_t('طلعتي على الطروطوار: رجع للطريق'));
    },

    onAction(w, k, id) {
      if (k === 'les-close') { L.hidden = true; return; }
      if (k === 'horn') {
        if (w.ac) { const o = w.ac.createOscillator(), g = w.ac.createGain(), t = w.ac.currentTime; o.type = 'square'; o.frequency.value = 420; g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4); o.connect(g); g.connect(w.ac.destination); o.start(t); o.stop(t + 0.4); }
        const b = w.carBox();
        if (b.cx > 55 && b.cx < 80 && b.cz > 0 && b.cz < 55) {
          const s = signRec(w, 'no-horn');
          lesson(w, 'horn', { title: _t('ممنوع المنبه هنا'), text: _t('نتا حدا السبيطار، وكاينة علامة "ممنوع استعمال المنبه". زمر غير إلا كان خطر حقيقي.'), signs: [{ id: 'no-horn' }, { id: 'hospital' }], hl: [s, signRec(w, 'hospital')] });
        } else w.toast(_t('📯 بيب! استعمل المنبه غير للضرورة'));
        return;
      }
      if (k === 'find') {
        const ids = [...new Set(w.signs.map((s) => s.id))];
        const groups = SIGNS.groups.map((g) => ({ g, list: ids.filter((i) => signInfo(i).group === g.id) })).filter((x) => x.list.length);
        const custom = ids.filter((i) => TXT[i]);
        w.card(`<h3>${_t('🔎 قلب على علامة')}</h3><p class="fr">${_t('ختار علامة، ونوريك فين كاينة فالمدينة.')}</p>
          ${groups.map(({ g, list }) => `<h4 class="find-g">${g.title}</h4><div class="find-grid">${list.map((i) => `<button data-k="go-sign" data-id="${i}"><img src="assets/signs/${i}.svg" alt=""><span>${signInfo(i).name}</span></button>`).join('')}</div>`).join('')}
          ${custom.length ? `<h4 class="find-g">${_t('أماكن')}</h4><div class="find-grid">${custom.map((i) => `<button data-k="go-sign" data-id="${i}"><span class="find-tex">🏰</span><span>${TXT[i].name}</span></button>`).join('')}</div>` : ''}
          <div class="row"><button data-k="close-card">${_t('سد')}</button></div>`);
        return;
      }
      if (k === 'go-sign') {
        const c = w.carBox();
        const list = w.signs.filter((s) => s.id === id).sort((a, b) => Math.hypot(a.x - c.cx, a.z - c.cz) - Math.hypot(b.x - c.cx, b.z - c.cz));
        const s = list[0]; if (!s) return;
        w.hideCard(); w.clearHighlights(); w.highlight(s.x, s.z, { y: s.top + 1.2 });
        st.target = { x: s.x, z: s.z, id, rec: s };
        w.toast(`${_t('🧭 سير لـ "{0}": تبع السهم الأصفر فالخريطة', signInfo(id).name)}`);
      }
    },

    start(w) { w.toast(_t('سوق على اليمين، واحترم العلامات 🚦')); },

    update(w, dt) {
      const c = w.car, b = w.carBox(), f = fwd(c.th), speed = Math.abs(c.v);
      const front = [b.cx + f[0] * CAR.length / 2, b.cz + f[1] * CAR.length / 2];
      const head = Math.abs(f[1]) > Math.abs(f[0]) ? (f[1] > 0 ? 'N' : 'S') : (f[0] > 0 ? 'E' : 'W');
      const T = w.time;

      /* traffic light cycle: NS green 10s, amber 2.5s, EW green 10s, amber 2.5s */
      const ph = T % 25;
      st.lightNS = ph < 10 ? 'g' : ph < 12.5 ? 'a' : 'r';
      st.lightEW = ph < 12.5 ? 'r' : ph < 22.5 ? 'g' : 'a';
      const paint = (list, s) => list.forEach((ls) => { ls[0].material.emissiveIntensity = s === 'r' ? 3 : 0; ls[1].material.emissiveIntensity = s === 'a' ? 3 : 0; ls[2].material.emissiveIntensity = s === 'g' ? 3 : 0; });
      paint(st.lamps.ns, st.lightNS); paint(st.lamps.ew, st.lightEW);

      /* other cars on the ring: follow the loop, stop behind us */
      const n = st.loop.length;
      st.ai.forEach((a) => {
        const i = Math.floor(a.s) % n, j = (i + 1) % n, t = a.s - Math.floor(a.s);
        const [x0, z0] = st.loop[i], [x1, z1] = st.loop[j];
        const [x2, z2] = st.loop[(i + 2) % n];
        a.x = x0 + (x1 - x0) * t; a.z = z0 + (z1 - z0) * t;
        const thA = Math.atan2(x1 - x0, z1 - z0), thB = Math.atan2(x2 - x1, z2 - z1);
        let d = thB - thA; d = Math.atan2(Math.sin(d), Math.cos(d));
        a.th = thA + d * t;
        const af = fwd(a.th), dx = b.cx - a.x, dz = b.cz - a.z;
        const ahead = dx * af[0] + dz * af[1], lat = Math.abs(dx * af[1] - dz * af[0]);
        const blocked = (ahead > 0 && ahead < 11 && lat < 2.6) || st.ai.some((o) => o !== a && ((o.x - a.x) * af[0] + (o.z - a.z) * af[1]) > 0 && ((o.x - a.x) * af[0] + (o.z - a.z) * af[1]) < 9 && Math.abs((o.x - a.x) * af[1] - (o.z - a.z) * af[0]) < 2);
        a.v += ((blocked ? 0 : 8) - a.v) * Math.min(1, dt * (blocked ? 4 : 0.8));
        a.s = (a.s + (a.v * dt) / 2) % n;
        a.m.group.position.set(a.x, 0, a.z); a.m.group.rotation.y = a.th;
        a.m.wheels.forEach((wh) => { wh.rotation.x += (a.v / 0.33) * dt; });
        a.ob.box = obb(a.x, a.z, a.th, CAR.length / 2, CAR.width / 2);
      });

      /* pedestrian on the school zebra */
      st.peds.forEach((p) => {
        p.t += dt;
        if (p.state === 'wait' && p.t > 7) { p.state = 'walk'; p.t = 0; }
        if (p.state === 'walk') {
          const z = p.g.position.z + p.dir * 1.3 * dt;
          p.g.position.z = z; p.g.rotation.y = p.dir > 0 ? 0 : Math.PI; p.g.position.y = Math.abs(Math.sin(p.t * 8)) * 0.05;
          if ((p.dir > 0 && z >= p.to) || (p.dir < 0 && z <= p.from)) { p.state = 'wait'; p.t = 0; p.dir *= -1; }
        }
        const onRoad = p.state === 'walk' && p.g.position.z > 134.5 && p.g.position.z < 145.5;
        if (onRoad && Math.abs(b.cz - 140) < 6 && Math.abs(front[0] - 40) < 2.5 && speed > 0.5) {
          lesson(w, 'zebra', { title: _t('خاصك توقف للراجل'), text: _t('الراجل كان كيقطع فممر الراجلين. اللي بدا كيقطع عندو الأسبقية: خاصك توقف وتخليه يدوز.'), signs: [{ id: 'crossing' }, { id: 'children' }], hl: [signRec(w, 'crossing')] });
        }
        if (onRoad && Math.hypot(b.cx - p.x, b.cz - p.g.position.z) < 2.6) { c.v = 0; w.toast(_t('⛔ وقف! كاين راجل قدامك')); }
      });

      /* speed: 60 in town, 30 near the school */
      const school = b.cx > 2 && b.cx < 62 && b.cz > 134 && b.cz < 146;
      const limit = school ? 8.5 : 17.5;
      st.speedT = speed > limit ? st.speedT + dt : 0;
      if (st.speedT > 0.8) {
        if (school) lesson(w, 'school-speed', { title: _t('نقص: حدا المدرسة'), text: _t('كاينة علامة "مكان كيدوزو منو الأطفال" ومخفض السرعة. هنا خاصك تسوق بالشوية بزاف (تقريبا 30 كلم/س): الدراري ممكن يخرجو فجأة.'), signs: [{ id: 'children' }, { id: 'bump' }], hl: [signRec(w, 'children'), signRec(w, 'bump')] });
        else lesson(w, 'speed', { title: _t('فتيتي السرعة'), text: _t('السرعة القصوى فهاد المدينة 60 كلم/س (العلامة فالدخلة ديال المدينة).'), signs: [{ id: 'speed-60' }], hl: [signRec(w, 'speed-60'), signRec(w, 'speed-60', 1)] });
      }

      /* stopping / parking zones (stopped for a while next to the pavement) */
      st.still = speed < 0.05 ? st.still + dt : 0;
      const inZ = (x0, x1, z0, z1) => b.cx > x0 && b.cx < x1 && b.cz > z0 && b.cz < z1;
      const pulled = b.cz > 73.1;   // pulled over to the right pavement (eastbound lane of Z=70)
      if (st.still > 1.2) {
        if (st.still > 2.5 && pulled && inZ(13, 57, 70.5, 75.2)) lesson(w, 'nopark', { title: _t('ممنوع التوقف هنا'), text: _t('علاش؟ حيت كاينة علامة "التوقف ممنوع". العلامة اللولة فيها سهم للفوق ↑ = هنا كيبدا المنع. العلامة الثانية فيها سهم للتحت ↓ = هنا كيسالي. من بعد النهاية تقدر توقف (ولقيتي حتى بلاصات P من بعد الضو).'), signs: [{ id: 'no-parking', panel: 'start', cap: _t('البداية') }, { id: 'no-parking', panel: 'end', cap: _t('النهاية') }], hl: [signRec(w, 'no-parking', 0), signRec(w, 'no-parking', 1)] });
        else if (pulled && inZ(148, 202, 70.5, 75.2)) lesson(w, 'nostop', { title: _t('ممنوع حتى الوقوف هنا'), text: _t('هاد العلامة (X حمر) كتمنع التوقف وحتى الوقوف القصير، ولو غير باش تهبط شي واحد. ↑ البداية، ↓ النهاية.'), signs: [{ id: 'no-stopping', panel: 'start', cap: _t('البداية') }, { id: 'no-stopping', panel: 'end', cap: _t('النهاية') }], hl: [signRec(w, 'no-stopping', 0), signRec(w, 'no-stopping', 1)] });
        else if (b.cx < -3 && inZ(-5.2, 0, 94, 114)) lesson(w, 'bus', { title: _t('بلاصة الطوبيس'), text: _t('هادي محطة الطوبيس (المربعات الصفرا). ما توقفش فيها: الطوبيس خاصو يوقف هنا والناس يطلعو ويهبطو.'), signs: [{ id: 'bus-stop' }], hl: [signRec(w, 'bus-stop')] });
        else if (b.cx < -3 && inZ(-5.2, 0, 32, 56)) lesson(w, 'taxi', { title: _t('محطة الطاكسيات'), text: _t('هاد البلاصة محجوزة للطاكسيات (كاينة العلامة ديالهم). قلب على بلاصة أخرى.'), signs: [{ id: 'taxi' }], hl: [signRec(w, 'taxi')] });
        else if (st.still > 2 && pulled && inZ(82, 132, 70.5, 75.2)) lesson(w, 'park-ok', { kind: 'ok', title: _t('مزيان! هنا مسموح'), text: _t('كاينة علامة P (موقف السيارات) والبلاصات مرسومين فالأرض. وقفتي فبلاصة مسموحة.'), signs: [{ id: 'parking' }], hl: [signRec(w, 'parking')], cool: 60 });
      }

      /* traffic light + stop + no-left: watch the front bumper crossing stop lines */
      const pf = st.lastFront && Math.hypot(st.lastFront[0] - front[0], st.lastFront[1] - front[1]) < 3 ? st.lastFront : front;  // ignore jumps (reset)
      const crossed = (axis, line, lo, hi) => {
        const a = axis === 'x' ? 0 : 1, o = 1 - a;
        return ((pf[a] < line && front[a] >= line) || (pf[a] > line && front[a] <= line)) && front[o] > lo && front[o] < hi;
      };
      const red = (s) => s === 'r';
      if ((head === 'E' && crossed('x', 63, 70, 75) && red(st.lightEW)) || (head === 'W' && crossed('x', 77, 65, 70) && red(st.lightEW))
        || (head === 'N' && crossed('z', 63, 65, 70) && red(st.lightNS)) || (head === 'S' && crossed('z', 77, 70, 75) && red(st.lightNS))) {
        lesson(w, 'red', { title: _t('حرقتي الضو الأحمر'), text: _t('الضو كان أحمر: خاصك توقف قبل الخط الأبيض حتى يولي أخضر. البرتقالي = وقف إلا قدرتي توقف بلا خطر.'), signs: [{ id: 'lights', cap: _t('إشارات ضوئية قريبة') }], hl: [signRec(w, 'lights')] });
      }
      // STOP: track the lowest speed in the 7 m before the line
      const stopApp = head === 'N' && b.cx > 134 && b.cx < 146 && front[1] > 126 && front[1] < 133.2 ? 'n'
        : head === 'S' && b.cx > 139 && b.cx < 146 && front[1] < 154 && front[1] > 146.8 ? 's' : null;
      if (stopApp) st.stopMin[stopApp] = Math.min(st.stopMin[stopApp] ?? 99, speed);
      if ((head === 'N' && crossed('z', 133, 134, 146)) || (head === 'S' && crossed('z', 147, 139, 146))) {
        const k = head === 'N' ? 'n' : 's';
        if ((st.stopMin[k] ?? 99) > 0.15) lesson(w, 'stop', { title: _t('ما وقفتيش عند "قف"'), text: _t('علامة "قف" كتفرض عليك توقف كاملة (الطوموبيل ما تتحركش) عند الخط، حتى إلا ما كاين حد. من بعد عطي الأسبقية وعاد دوز.'), signs: [{ id: 'stop' }], hl: [signRec(w, 'stop', head === 'N' ? 0 : 1)] });
        st.stopMin[k] = 99;
      }
      // one-way street taken the wrong way
      if (head === 'S' && b.cx > 135 && b.cx < 145 && b.cz > 78 && b.cz < 132) {
        st.wrongT += dt;
        if (st.wrongT > 0.3) lesson(w, 'noentry', { title: _t('دخلتي فالاتجاه الممنوع'), text: _t('هاد الزنقة ذات اتجاه واحد (من الجنوب للشمال). فالدخلة ديالها من هاد الجيهة كاينة علامة "ممنوع الدخول". رجع بحذر.'), signs: [{ id: 'no-entry' }, { id: 'one-way' }], hl: [signRec(w, 'no-entry'), signRec(w, 'one-way')] });
      } else st.wrongT = 0;
      // no left turn at (140,70) when coming from the south
      const inBox = b.cx > 135 && b.cx < 145 && b.cz > 65 && b.cz < 75;
      if (inBox && !st.inBox) st.inBox = head;
      if (!inBox && st.inBox) {
        if (st.inBox === 'N' && head === 'W') lesson(w, 'noleft', { title: _t('ممنوع تدور لليسار هنا'), text: _t('قبل الملتقى كاينة علامة "ممنوع الدوران نحو اليسار". كان خاصك تمشي نيشان ولا لليمين.'), signs: [{ id: 'no-left' }], hl: [signRec(w, 'no-left')] });
        st.inBox = null;
      }
      // driving on the left side of the road
      const onRoadV = R.find((x) => Math.abs(b.cx - x) < HALF), onRoadH = R.find((z) => Math.abs(b.cz - z) < HALF);
      let wrongSide = false;
      if (onRoadV != null && onRoadH == null && !(onRoadV === 140 && b.cz > 75 && b.cz < 135)) wrongSide = (head === 'N' && b.cx > onRoadV + 0.6) || (head === 'S' && b.cx < onRoadV - 0.6);
      if (onRoadH != null && onRoadV == null) wrongSide = (head === 'E' && b.cz < onRoadH - 0.6) || (head === 'W' && b.cz > onRoadH + 0.6);
      st.sideT = wrongSide && speed > 2 ? (st.sideT || 0) + dt : 0;
      if (st.sideT > 2.5) lesson(w, 'side', { title: _t('سوق على اليمين'), text: _t('فالمغرب كنسوقو على اليمين ديال الطريق. الجيهة اليسرى ديال الخط الأبيض للي جايين من القدام (ولا باش تتجاوز).'), signs: [{ id: 'two-way', cap: _t('طريق بجوج اتجاهات') }] });
      // dead end and kasbah
      if (b.cx > 100 && b.cx < 110 && b.cz > 150 && b.cz < 160 && head === 'N') lesson(w, 'deadend', { kind: 'ok', title: _t('طريق مسدودة'), text: _t('هاد الزنقة ما عندهاش مخرج (العلامة ديال "طريق مسدودة" فالدخلة). غادي تحتاج ترجع بالمارشاريير ولا تدور.'), signs: [{ id: 'dead-end' }], hl: [signRec(w, 'dead-end')], cool: 60 });
      if (b.cx > 160 && b.cx < 190 && b.cz > 134 && b.cz < 146 && speed < 6) lesson(w, 'kasbah', { kind: 'ok', title: _t('🏰 وصلتي للموقع السياحي'), text: _t('هادي هي القصبة. اللوحات البنية (موقع سياحي) كيوريو الطريق للأماكن السياحية والثقافية.'), signs: [{ id: 'tourist', tex: '🏰', cap: _t('موقع سياحي') }], cool: 90 });

      /* sign finder: arrived? */
      if (st.target && Math.hypot(st.target.x - b.cx, st.target.z - b.cz) < 13) {
        const id = st.target.id, info = signInfo(id), g = GUIDE.signs?.[id] || TXT[id] || {};
        lesson(w, 'found-' + id + Math.round(T), { kind: 'ok', title: `${_t('لقيتيها: {0}', info.name)}`, text: `${info.desc || ''}${g.do?.length ? '<br>' + g.do.map((x) => '• ' + x).join('<br>') : ''}`, signs: [TXT[id] ? { id, tex: '🏰', cap: info.name } : { id, panel: st.target.rec.panel }], hl: [st.target.rec], cool: 0 });
        st.target = null;
      }
      if (st.target) w.hint(`${_t('🧭 {0}: {1} م', signInfo(st.target.id).name, Math.round(Math.hypot(st.target.x - b.cx, st.target.z - b.cz)))}`);
      else w.hint(`${head === 'N' ? _t('شمال') : head === 'S' ? _t('جنوب') : head === 'E' ? _t('شرق') : _t('غرب')} · ${school ? _t('منطقة مدرسة 30') : _t('المدينة 60')}`);
      st.lastFront = front;
    },
  };
}
