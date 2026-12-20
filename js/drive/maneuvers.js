/* Exam maneuvers (مناورات الامتحان). Each level: build(world) once, reset(world) puts the car at the start,
 * update(world, dt) checks the rules (fail = the car stalls and we explain why; success = stars).
 */
import { DEG, wrap, inRect, CAR, noiseTexture } from './engine.js?v=30';

const allIn = (w, x0, x1, z0, z1) => w.carBox().corners.every((p) => inRect(p, x0, x1, z0, z1));
const stopped = (w, dt, need = 0.8) => { w._still = Math.abs(w.car.v) < 0.01 ? (w._still || 0) + dt : 0; return w._still > need; };

// asphalt area + grass + some scenery around it
function site(w, cx, cz, width, length, { buildings = true } = {}) {
  w.plane(0, 0, 600, 600, '#7aa357', { y: 0, map: noiseTexture('grass', '#7aa357', 26, 256), repeat: [60, 60] });
  w.plane(cx, cz, width, length, '#5b6170', { y: 0.005, map: noiseTexture('asphalt', '#5b6170', 22, 256), repeat: [width / 6, length / 6] });
  const rnd = (i) => ((Math.sin(i * 91.7) * 43758.5) % 1 + 1) % 1;
  if (buildings) {
    const cols = ['#efe6d6', '#e9d3b0', '#d9b48f', '#f4efe6', '#cfd8e3'];
    for (let i = 0; i < 14; i++) {
      const side = i % 2 ? 1 : -1, z = cz - length / 2 + (i / 14) * length + 4;
      const h = 4 + rnd(i) * 9, d = 8 + rnd(i + 3) * 6;
      w.box(cx + side * (width / 2 + 12 + d / 2), h / 2, z, d, h, 7, cols[i % cols.length]);
    }
  }
  for (let i = 0; i < 24; i++) {
    const side = i % 2 ? 1 : -1, z = cz - length / 2 + rnd(i + 7) * length;
    w.tree(cx + side * (width / 2 + 4 + rnd(i + 1) * 5), z, 0.8 + rnd(i + 2) * 0.5);
  }
}

const hitFail = (w, hit) => {
  if (hit.tag === 'curb') w.fail(_t('طلعتي على الطروطوار'), _t('الرويضة ضربات الحاشية ديال الطروطوار. فالامتحان هادي غلطة كتسقط.'), _t('رجع بالشوية، وصحح الفولان قبل ما تقرب بزاف للحاشية.'));
  else if (hit.tag === 'cone') w.fail(_t('ضربتي القمع'), _t('الطوموبيل لمسات واحد القمع (plot). فالامتحان ممنوع تلمس حتى قمع.'), _t('نقص السرعة وشوف فالمرايات، ولا بدل الكاميرا 🎥 باش تشوف من الفوق.'));
  else w.fail(_t('ضربتي طوموبيل'), _t('لمستي طوموبيل أخرى. هادي غلطة كتسقط فالامتحان.'), _t('سوق بالشوية بزاف وراقب المسافة فالمرايات.'));
};

/* ------------------------------------------------------------------ */
const creneau = {
  id: 'creneau', title: _t('الوقوف بين جوج طوموبيلات'), fr: 'Créneau (stationnement en marche arrière)',
  goal: _t('دخل لور وحط الطوموبيل بين جوج طوموبيلات، موازية للطروطوار، بلا ما تلمس والو.'),
  tips: [
    _t('شعل الإشارة اليمنى ▶ (كتبين بلي غادي توقف).'),
    _t('دخل الفيتاس R، وشوف فالمرايات وفي اللور.'),
    _t('رجع مستقيم حتى تولي الرويضة اللورانية ديالك قد المؤخرة ديال الطوموبيل اللي حداك.'),
    _t('دور الفولان كامل لليمين وكمل لور بالشوية.'),
    _t('ملي تولي الطوموبيل مايلة تقريبا 45°، رجع الفولان للوسط وكمل لور.'),
    _t('ملي الركن القدامي ديالك يفوت الطوموبيل اللي قدام، دور الفولان كامل لليسار.'),
    _t('ملي تولي موازية، وقف وصحح لقدام شوية إلا خاص.'),
  ],
  maxSpeed: 3.5, caster: 0.15,
  build(w) {
    site(w, 2, 5, 12, 80);
    w.curb(-5.25, 5, 80, 2.5); w.curb(9.25, 5, 80, 2.5, 0, _t('طلعتي على الطروطوار'));
    w.paint(-1.75, -35, -1.75, 45, 0.12, '#ffffff', 0.9);
    w.paint(3.2, -35, 3.2, 45, 0.15, '#ffffff', 2.5);
    w.paint(-4, -0.1, -1.75, -0.1, 0.12, '#ffd43b'); w.paint(-4, 6.9, -1.75, 6.9, 0.12, '#ffd43b');
    w.parked(-2.9, 9.0, 0, '#c92a2a'); w.parked(-2.9, -2.2, 0, '#495057');
    w.parked(-2.9, 15.6, 0, '#e8e3d9'); w.parked(-2.9, -8.9, 0, '#2b8a3e');
    w.parked(5.4, 26, Math.PI, '#868e96');
  },
  reset(w) { w.car.p = [-0.32, 9.0 - CAR.centerOff]; w.car.th = 0; },
  onHit: hitFail,
  update(w, dt) {
    const c = w.car, b = w.carBox().corners;
    if (c.v < -0.1 && c.blink !== 1) w.warn('blink', _t('ما شعلتيش الإشارة اليمنى قبل ما تبدا'));
    if (c.gearChanges > 6) return w.fail(_t('بزاف ديال المناورات'), _t('بدلتي الفيتاس بزاف ديال المرات. فالامتحان عندك عدد محدود ديال التصحيحات.'), _t('تبع الخطوات بالترتيب، وتحرك بالشوية باش ما تحتاجش تصحح بزاف.'));
    const th = c.th / DEG;
    if (c.gear !== 'R' && th < 5 && c.p[1] > 6.9) w.hint(_t('دخل الفيتاس R'));
    else if (c.p[1] > 6.9 && th < 5) w.hint(_t('رجع مستقيم حتى تولي الرويضة اللورانية قد المؤخرة ديال الحمرا'));
    else if (th < 35 && b[0][1] > 7.2) w.hint(_t('دور الفولان كامل لليمين ↻ وكمل لور'));
    else if (b[0][1] > 7.0) w.hint(_t('رجع الفولان للوسط وكمل لور'));
    else if (th > 6) w.hint(_t('دابا دور الفولان كامل لليسار ↺'));
    else if (w.carBox().corners[1][0] > -1.55) w.hint(_t('بعيد على الطروطوار: صحح باش تقرب ليه'));
    else w.hint(_t('وقف وسط البلاصة، وصحح إلا خاص'));
    if (allIn(w, -4.0, -1.55, -0.05, 6.85) && Math.abs(c.th) < 7 * DEG && stopped(w, dt)) {
      w.success({ penalty: c.gearChanges > 3 ? 1 : 0, note: c.gearChanges > 3 ? _t('حاول تديرها بأقل ديال التصحيحات.') : '' });
    }
  },
};

/* ------------------------------------------------------------------ */
const bataille = {
  id: 'bataille', title: _t('الوقوف فبلاصة (لور)'), fr: 'Rangement en bataille',
  goal: _t('دخل لور للبلاصة الصفرا بين جوج طوموبيلات، ووقف مستقيم.'),
  tips: [
    _t('شعل الإشارة اليمنى ▶.'),
    _t('زيد لقدام حتى تفوت البلاصة الصفرا بشوية (تقريبا 2 م).'),
    _t('وقف ودخل الفيتاس R.'),
    _t('رجع بالشوية ودور الفولان كامل لليمين.'),
    _t('ملي تولي الطوموبيل مستقيمة مع البلاصة، رجع الفولان للوسط.'),
    _t('كمل لور مستقيم ووقف قبل ما تقرب للحاشية.'),
  ],
  maxSpeed: 3.5, caster: 0.15,
  build(w) {
    site(w, 0, 4, 34, 22);
    w.curb(0, 13.6, 2.2, 34, 0);
    for (const x of [-6.5, -3.9, -1.3, 1.3, 3.9, 6.5]) w.paint(x, 7, x, 12.2, 0.12, Math.abs(x) === 1.3 ? '#ffd43b' : '#ffffff');
    w.paint(-1.3, 12.2, 1.3, 12.2, 0.12, '#ffd43b');
    for (const x of [-9.1, 9.1]) w.paint(x, 7, x, 12.2, 0.12);
    w.parked(-2.6, 9.6, Math.PI, '#e8e3d9'); w.parked(2.6, 9.6, Math.PI, '#c92a2a');
    w.parked(-5.2, 9.6, 0, '#1971c2'); w.parked(7.8, 9.6, Math.PI, '#495057');
    w.paint(-16, 0, 16, 0, 0.12, '#ffffff', 1.5);
  },
  reset(w) { w.car.p = [-5 - CAR.centerOff, 3.3]; w.car.th = 90 * DEG; },
  onHit: hitFail,
  update(w, dt) {
    const c = w.car;
    if (c.v < -0.1 && c.blink !== 1) w.warn('blink', _t('ما شعلتيش الإشارة اليمنى'));
    if (c.gearChanges > 7) return w.fail(_t('بزاف ديال المناورات'), _t('بدلتي الفيتاس بزاف ديال المرات.'), _t('فوت البلاصة بشوية قبل ما ترجع، وبدا الدورة كاملة من الأول.'));
    const back = Math.abs(wrap(c.th - Math.PI)) / DEG;
    const cx = c.p[0] + Math.sin(c.th) * CAR.centerOff;
    if (c.gear === 'D' && cx < 4.3 && back > 60) w.hint(_t('زيد لقدام حتى تفوت البلاصة الصفرا بشوية'));
    else if (c.gear === 'D' && back > 60) w.hint(_t('وقف ودخل R'));
    else if (back > 12) w.hint(_t('رجع ودور الفولان كامل لليمين ↻'));
    else w.hint(_t('رجع الفولان للوسط وكمل لور مستقيم، ووقف قبل الحاشية'));
    if (allIn(w, -1.35, 1.35, 7.0, 12.45) && stopped(w, dt)) {
      if (back < 7) w.success();
      else if (Math.abs(wrap(c.th)) < 7 * DEG) w.success({ penalty: 1, note: _t('دخلتي لقدام. فالامتحان كيطلبو غالبا تدخل لور.') });
    }
  },
};

/* ------------------------------------------------------------------ */
// path for the reverse course: straight, then a 90° curve
const REV_PATH = (() => {
  const pts = [];
  for (let z = 4; z >= -10; z -= 1) pts.push([0, z]);
  for (let a = 0; a >= -Math.PI / 2; a -= Math.PI / 24) pts.push([-8 + 8 * Math.cos(a), -10 + 8 * Math.sin(a)]);
  for (let x = -9; x >= -18; x -= 1) pts.push([x, -18]);
  return pts;
})();
const distToPath = (x, z) => {
  let d = Infinity;
  for (let i = 1; i < REV_PATH.length; i++) {
    const [ax, az] = REV_PATH[i - 1], [bx, bz] = REV_PATH[i];
    const vx = bx - ax, vz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
    d = Math.min(d, Math.hypot(x - (ax + vx * t), z - (az + vz * t)));
  }
  return d;
};
const reverse = {
  id: 'reverse', title: _t('المارشاريير (الرجوع للور)'), fr: 'Marche arrière',
  goal: _t('رجع للور وسط الأقماع: خط مستقيم من بعد منعرج، حتى للمربع الأخضر.'),
  tips: [
    _t('دخل الفيتاس R، ودور راسك تشوف من الزاج اللوراني (ولا الكاميرا 🎥).'),
    _t('رجع بالشوية بزاف: نتا كتسوق بالفران.'),
    _t('فالخط المستقيم: صحح غير بشوية فالفولان.'),
    _t('ملي توصل للمنعرج، دور الفولان لليمين باش اللور ديال الطوموبيل يتبع المنعرج.'),
    _t('بقا ديما وسط الأقماع، ووقف فوسط المربع الأخضر.'),
  ],
  maxSpeed: 3, caster: 0.1, chase: [7.8, 4.2],
  build(w) {
    site(w, -7, -7, 36, 42);
    for (let i = 0; i < REV_PATH.length - 1; i += 2) {
      const [ax, az] = REV_PATH[i], [bx, bz] = REV_PATH[i + 1];
      const len = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / len, nz = (bx - ax) / len;
      w.cone(ax + nx * 1.8, az + nz * 1.8); w.cone(ax - nx * 1.8, az - nz * 1.8);
    }
    w.plane(-14.5, -18, 5, 3.6, '#2fb344', { y: 0.012 });
  },
  reset(w) { w.car.p = [0, 2.6 - CAR.centerOff]; w.car.th = 0; w.car.gear = 'D'; },
  onHit: hitFail,
  update(w, dt) {
    const c = w.car, b = w.carBox();
    if (Math.abs(c.v) > 1.6) w.warn('speed', _t('رجعتي بالزربة: فالمارشاريير خاصك تمشي بالشوية بزاف'));
    if (c.gearChanges > 4) return w.fail(_t('بزاف ديال التصحيحات'), _t('بدلتي الفيتاس بزاف ديال المرات.'), _t('رجع بالشوية باش ما تحتاجش ترجع لقدام.'));
    if (distToPath(b.cx, b.cz) > 2.1) return w.fail(_t('خرجتي من الممر'), _t('الطوموبيل خرجات من بين الأقماع.'), _t('صحح بكري وبشوية: فالمارشاريير الطوموبيل كتدور بالزربة.'));
    if (c.gear !== 'R') w.hint(_t('دخل الفيتاس R'));
    else if (b.cz > -8) w.hint(_t('رجع مستقيم وبالشوية'));
    else if (b.cx > -7) w.hint(_t('دور الفولان لليمين ↻ باش تتبع المنعرج'));
    else w.hint(_t('رجع الفولان للوسط ووقف فالمربع الأخضر'));
    if (allIn(w, -17.2, -11.8, -19.9, -16.1) && stopped(w, dt)) w.success();
  },
};

/* ------------------------------------------------------------------ */
const SLOPE = 0.1, RAMP0 = 0, RAMP1 = 20, TOP = (RAMP1 - RAMP0) * SLOPE;
const hill = {
  id: 'hill', title: _t('الطلعة (الإقلاع فالعقبة)'), fr: 'Démarrage en côte',
  goal: _t('نتا واقف فوسط طلعة 10%. طلع حتى للخط الأبيض الفوقاني بلا ما ترجع الطوموبيل للور.'),
  tips: [
    _t('فران اليد P مشدود والفيتاس D.'),
    _t('شعل الإشارة اليسرى ◀ (خارج من جنب الطريق).'),
    _t('ضغط على الغاز شوية باش المحرك يقدر يهز الطوموبيل.'),
    _t('وانت ضاغط على الغاز، حيد فران اليد P.'),
    _t('إلا حيدتي فران اليد بلا غاز، الطوموبيل غادي ترجع للور: هادي هي الغلطة.'),
    _t('طلع بالشوية حتى للخط الفوقاني.'),
  ],
  maxSpeed: 4, caster: 0.3,
  build(w) {
    w.ground = (x, z) => (z <= RAMP0 ? 0 : z >= RAMP1 ? TOP : (z - RAMP0) * SLOPE);
    w.plane(0, 0, 600, 600, '#7aa357', { y: -0.01, map: noiseTexture('grass', '#7aa357', 26, 256), repeat: [60, 60] });
    const asphalt = noiseTexture('asphalt', '#5b6170', 22, 256);
    w.plane(0, -15, 7, 30, '#5b6170', { y: 0.005, map: asphalt });
    const len = Math.hypot(RAMP1 - RAMP0, TOP);
    const ramp = w.box(0, TOP / 2 - 0.2, (RAMP0 + RAMP1) / 2, 7, 0.4, len, '#5b6170');
    ramp.rotation.x = -Math.atan(SLOPE);
    w.box(0, TOP / 2, RAMP1 + 15, 7, TOP, 30, '#5b6170');
    for (const x of [-4, 4]) {
      w.box(x, 1.5, 5, 1, 3 + TOP, 80, '#b8b2a6');
      w.solid(x, 5, 0, 80, 1, 'curb', _t('ضربتي الحيط'));
    }
    w.box(0, TOP + 0.02, RAMP1 + 4, 6.5, 0.04, 0.35, '#ffffff');
    w.box(0, TOP / 2 + 0.25, 3.5, 6.5, 0.02, 0.3, '#ffd43b').rotation.x = -Math.atan(SLOPE);
    for (let i = 0; i < 10; i++) w.tree(i % 2 ? 9 : -9, -20 + i * 6, 0.9);
    w.box(-12, 4, 30, 10, 8, 10, '#efe6d6'); w.box(13, 5, 22, 9, 10, 12, '#e9d3b0');
    w.sign('climb', -5.2, -6, Math.PI);
  },
  reset(w) {
    w.car.p = [0.4, 5.2]; w.car.th = 0; w.car.hand = true; w._z0 = 5.2; w._handGas = 0;
  },
  onHit: hitFail,
  update(w, dt) {
    const c = w.car;
    if (Math.abs(c.v) > 0.05 && c.blink !== -1) w.warn('blink', _t('ما شعلتيش الإشارة اليسرى قبل ما تتحرك'));
    if (w._z0 - c.p[1] > 0.35) return w.fail(_t('رجعات الطوموبيل للور'), _t('حيدتي فران اليد قبل ما يكون الغاز كافي، والطوموبيل رجعات للور فالطلعة.'), _t('ضغط على الغاز الأول، عاد حيد فران اليد شوية بشوية.'));
    if (c.hand && w.input.gas) { w._handGas += dt; if (w._handGas > 1.2) w.hint(_t('دابا حيد فران اليد P ↓')); }
    else if (c.hand) w.hint(_t('ضغط على الغاز ↑ وحيد فران اليد P'));
    else w.hint(_t('طلع حتى للخط الأبيض الفوقاني'));
    if (w.carBox().corners[0][1] > RAMP1 + 4) w.success();
  },
};

/* ------------------------------------------------------------------ */
const CONES = [10, 20, 30, 40, 50];
const STOP_Z = 66;
const circuit = {
  id: 'circuit', title: _t('الدورة (السلالوم + قف)'), fr: 'Circuit : slalom et arrêt au stop',
  goal: _t('دوز بين الأقماع مرة على اليسار ومرة على اليمين، من بعد وقف بالضبط قبل خط "قف".'),
  tips: [
    _t('تبع النقط الصفرا المرسومة فالأرض.'),
    _t('القمع الأول خليه على يمينك (دوز على اليسار ديالو)، والثاني على يسارك، وهكذا.'),
    _t('ما تفوتش 20 كلم/س.'),
    _t('فالآخر وقف قبل الخط الأبيض ديال "قف" بلا ما تفوتو.'),
  ],
  maxSpeed: 6, caster: 0.6,
  build(w) {
    site(w, 0, 34, 12, 86);
    w.paint(-4.6, -6, -4.6, 74, 0.15); w.paint(4.6, -6, 4.6, 74, 0.15);
    for (let z = -4; z < 76; z += 6) { w.cone(-5.2, z); w.cone(5.2, z); }
    CONES.forEach((z) => w.cone(0, z));
    // guidance dots
    for (let z = 2; z < 56; z += 1.2) {
      const x = z > 4 && z < 56 ? 1.8 * Math.sin(((z - 10) / 10) * Math.PI + Math.PI / 2) * Math.min(1, (z - 4) / 6, (56 - z) / 6) : 0;
      w.box(x, 0.02, z, 0.22, 0.02, 0.22, '#ffd43b');
    }
    w.box(0, 0.02, STOP_Z, 9, 0.03, 0.5, '#ffffff');
    w.sign('stop', -5.6, STOP_Z + 0.6, Math.PI);
  },
  reset(w) { w.car.p = [0, -2.5]; w.car.th = 0; w._lastZ = null; },
  onHit: hitFail,
  update(w, dt) {
    const c = w.car, b = w.carBox(), front = b.corners[0][1];
    if (Math.abs(c.v) > 5.6) w.warn('speed', _t('فتيتي 20 كلم/س'));
    if (w._lastZ != null) {
      CONES.forEach((z, i) => {
        if (w._lastZ < z && b.cz >= z) {
          const left = b.cx > 0;   // left of a car heading +z = +x
          if (left !== (i % 2 === 0)) w.fail(_t('الجيهة الغالطة ديال القمع'), `${_t('القمع رقم {0} خاصك تخليه على {1}.', i + 1, i % 2 === 0 ? _t('يمينك') : _t('يسارك'))}`, _t('تبع النقط الصفرا وبدل الجيهة قبل القمع بكري.'));
        }
      });
    }
    w._lastZ = b.cz;
    if (front > STOP_Z + 0.4) return w.fail(_t('فوتي خط "قف"'), _t('خاصك توقف كاملة قبل الخط، ماشي فوقو ولا من بعدو.'), _t('نقص السرعة من بكري وفرن بالشوية.'));
    w.hint(front < 56 ? _t('دوز بين الأقماع: يسار، يمين، يسار…') : _t('وقف قبل الخط الأبيض ديال "قف"'));
    if (front > STOP_Z - 2 && stopped(w, dt, 0.9)) w.success();
  },
};

export const LEVELS = { creneau, bataille, reverse, hill, circuit };
