/* السوق: small games for the manoeuvres of the practical test.
 *   creneau : parallel parking, reversing between two parked cars (seen from above)
 *   bay     : reversing into a free parking space (seen from above)
 *   hill    : hill start with clutch, gas and handbrake (seen from the side)
 * DriveGame.mount(element, levelId, { L, icon, onWin(stars), next }) -> { destroy() }
 * Flutter later: one Flame game per level, same rules and numbers.
 */
(() => {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- shared: canvas, loop, overlay ---------- */
  function setup(root, ratio) {
    const cv = document.createElement('canvas');
    cv.dir = 'ltr'; // numbers and units drawn left to right
    cv.className = 'game-canvas';
    root.append(cv);
    const ctx = cv.getContext('2d');
    const size = () => {
      const w = root.clientWidth, h = Math.round(w * ratio), dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.direction = 'ltr';
      return { w, h };
    };
    return { cv, ctx, size };
  }

  function loop(step) {
    let last = performance.now(), id = 0, on = true;
    const tick = (t) => {
      if (!on) return;
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      step(dt);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => { on = false; cancelAnimationFrame(id); };
  }

  // Holds while pressed (finger or mouse); returns a getter.
  function holdButton(btn) {
    let down = false;
    const on = (e) => { down = true; btn.classList.add('down'); btn.setPointerCapture?.(e.pointerId); e.preventDefault(); };
    const off = () => { down = false; btn.classList.remove('down'); };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('lostpointercapture', off);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return () => down;
  }

  function overlay(root, o, { win, title, text, stars = 0, retry, next }) {
    const box = document.createElement('div');
    box.className = `game-over ${win ? 'win' : 'fail'}`;
    box.innerHTML = `
      <div class="go-card">
        <span class="go-ico">${o.icon(win ? 'check' : 'close', 30, 2.6)}</span>
        <b>${title}</b>
        ${win ? `<div class="go-stars">${[1, 2, 3].map((k) => `<i class="${k <= stars ? 'on' : ''}">★</i>`).join('')}</div>` : ''}
        ${text ? `<small>${text}</small>` : ''}
        <div class="go-btns">
          <button class="btn btn-gray" data-go="retry">${o.icon('redo', 18, 2.2)} ${o.L('عاود', 'أعد')}</button>
          ${win && next ? `<button class="btn btn-filled" data-go="next">${o.L('الجاي', 'التالي')} ${o.icon('fwd', 18, 2.4)}</button>` : ''}
        </div>
      </div>`;
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      if (b.dataset.go === 'retry') { box.remove(); retry(); } else next();
    });
    root.append(box);
  }

  /* ---------- parking (top view) ----------
   * World in meters, y goes down. The car is a bicycle model: x/y = middle of the rear axle,
   * th = heading (0 = up), delta = front wheels angle. */
  const CAR = { len: 4.2, wid: 1.8, rear: 0.85, base: 2.6, maxSteer: 0.62 };

  const PARKING = {
    creneau: {
      W: 12, H: 15, start: { x: 8.1, y: 4.3, th: 0 },
      // road on the left, parked cars along the curb on the right, a 7.2 m space between them
      walls: [[11.5, -1, 13, 17]],
      cars: [[9.6, 0.6, 11.4, 4.9, '#c9cfcc'], [9.6, 12.1, 11.4, 16.3, '#e2a62b']],
      target: [9.1, 4.95, 11.5, 12.05], aligned: (th) => Math.abs(Math.sin(th)) < 0.16,
      lines: [[4.6, 0, 4.6, 15, true]],
    },
    bay: {
      W: 12, H: 15, start: { x: 3.2, y: 13.9, th: 0 },
      // three spaces on the right side, 2.9 m wide and 5.2 m deep; the middle one is free
      walls: [[11.8, -1, 13, 16]],
      cars: [[7.4, 5.75, 11.6, 7.55, '#cf6a43'], [7.4, 11.55, 11.6, 13.35, '#c9cfcc']],
      target: [6.6, 8.1, 11.8, 11.0], aligned: (th) => Math.abs(Math.cos(th)) < 0.16,
      lines: [[6.6, 5.2, 11.8, 5.2], [6.6, 8.1, 11.8, 8.1], [6.6, 11.0, 11.8, 11.0], [6.6, 13.9, 11.8, 13.9]],
    },
  };

  function carPoly(c) {
    const f = [Math.sin(c.th), -Math.cos(c.th)], r = [Math.cos(c.th), Math.sin(c.th)];
    const pt = (a, b) => [c.x + f[0] * a + r[0] * b, c.y + f[1] * a + r[1] * b];
    const fr = CAR.len - CAR.rear, h = CAR.wid / 2;
    return [pt(fr, -h), pt(fr, h), pt(-CAR.rear, h), pt(-CAR.rear, -h)];
  }
  const rectPoly = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  function overlap(a, b) { // separating axis test for two convex polygons
    for (const poly of [a, b]) {
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const ax = q[1] - p[1], ay = p[0] - q[0];
        let [amin, amax, bmin, bmax] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const v of a) { const d = v[0] * ax + v[1] * ay; amin = Math.min(amin, d); amax = Math.max(amax, d); }
        for (const v of b) { const d = v[0] * ax + v[1] * ay; bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
        if (amax < bmin || bmax < amin) return false;
      }
    }
    return true;
  }
  const inside = (pts, [x1, y1, x2, y2]) => pts.every(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // A car drawn pointing up, centered on its middle, in meters.
  function drawCar(ctx, color, steer = null) {
    const w = CAR.wid, l = CAR.len;
    ctx.fillStyle = '#1d2622';
    const wheel = (x, y, a) => { ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillRect(-0.13, -0.33, 0.26, 0.66); ctx.restore(); };
    const fy = -l / 2 + 0.85, ry = l / 2 - 0.85;
    wheel(-w / 2, fy, steer || 0); wheel(w / 2, fy, steer || 0); wheel(-w / 2, ry, 0); wheel(w / 2, ry, 0);
    ctx.fillStyle = color; roundRect(ctx, -w / 2 + 0.04, -l / 2, w - 0.08, l, 0.45); ctx.fill();
    ctx.fillStyle = 'rgba(15, 30, 40, .55)';
    roundRect(ctx, -w / 2 + 0.22, -l / 2 + 0.95, w - 0.44, 0.75, 0.2); ctx.fill();   // windscreen
    roundRect(ctx, -w / 2 + 0.25, l / 2 - 1.05, w - 0.5, 0.5, 0.18); ctx.fill();     // rear window
    ctx.fillStyle = 'rgba(255, 255, 255, .85)';
    ctx.fillRect(-w / 2 + 0.2, -l / 2 + 0.05, 0.35, 0.12); ctx.fillRect(w / 2 - 0.55, -l / 2 + 0.05, 0.35, 0.12); // lights
  }

  function parking(root, id, o) {
    const lv = PARKING[id];
    const { ctx, size } = setup(root, lv.H / lv.W);
    const ui = document.createElement('div');
    ui.className = 'game-ui';
    ui.innerHTML = `
      <label class="steer"><span>${o.icon('back', 18, 2.6)}</span><input type="range" min="-100" max="100" value="0" dir="ltr" aria-label="${o.L('الفولان', 'المقود')}"><span>${o.icon('fwd', 18, 2.6)}</span></label>
      <div class="pedals">
        <button class="pedal" data-p="rev">${o.icon('back', 18, 2.6).replace('<svg', '<svg style="transform:rotate(90deg)"')} ${o.L('اللور', 'الخلف')}</button>
        <button class="pedal" data-p="fwd">${o.icon('back', 18, 2.6).replace('<svg', '<svg style="transform:rotate(-90deg)"')} ${o.L('القدام', 'الأمام')}</button>
      </div>`;
    root.append(ui);
    const range = ui.querySelector('input');
    // in a right-to-left page the arrows and slider stay physical: left is left
    ui.querySelector('.steer').setAttribute('dir', 'ltr');
    const fwd = holdButton(ui.querySelector('[data-p="fwd"]')), rev = holdButton(ui.querySelector('[data-p="rev"]'));
    const keys = {};
    const kd = (e) => { if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { keys[e.key] = true; e.preventDefault(); } };
    const ku = (e) => { keys[e.key] = false; };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);

    let car, still, moves, lastDir, done, stop, dims = size();
    const obstacles = [...lv.walls.map(rectPoly), ...lv.cars.map((c) => rectPoly(c))];
    const reset = () => {
      car = { ...lv.start, v: 0, delta: 0 };
      range.value = 0; still = 0; moves = 0; lastDir = 0; done = false;
    };
    reset();
    const onResize = () => { dims = size(); };
    window.addEventListener('resize', onResize);

    const end = (win, why) => {
      done = true;
      const stars = moves <= 2 ? 3 : moves <= 4 ? 2 : 1;
      if (win) o.onWin?.(stars);
      overlay(root, o, {
        win, stars, title: win ? o.L('مزيان!', 'أحسنت!') : why,
        text: win ? (moves === 1 ? o.L('حركة وحدة', 'حركة واحدة') : o.L(`${moves} ديال الحركات`, `${moves} حركات`)) : '',
        retry: reset, next: o.next,
      });
    };

    function step(dt) {
      if (!done) {
        if (keys.ArrowLeft) range.value = Math.max(-100, +range.value - 160 * dt);
        if (keys.ArrowRight) range.value = Math.min(100, +range.value + 160 * dt);
        car.delta = (range.value / 100) * CAR.maxSteer;
        const target = fwd() || keys.ArrowUp ? 1.7 : rev() || keys.ArrowDown ? -1.3 : 0;
        const acc = target === 0 || Math.sign(target) !== Math.sign(car.v) ? 4 : 1.6;
        car.v += clamp(target - car.v, -acc * dt, acc * dt);
        if (Math.abs(car.v) < 0.02 && target === 0) car.v = 0;
        const dir = Math.sign(car.v);
        if (dir && dir !== lastDir) { moves++; lastDir = dir; }
        car.x += car.v * Math.sin(car.th) * dt;
        car.y -= car.v * Math.cos(car.th) * dt;
        car.th += (car.v / CAR.base) * Math.tan(car.delta) * dt;
        const poly = carPoly(car);
        if (obstacles.some((ob) => overlap(poly, ob))) end(false, o.L('ضربتي!', 'اصطدمت!'));
        else if (poly.some(([x, y]) => x < -0.5 || x > lv.W + 0.5 || y < -1 || y > lv.H + 1)) end(false, o.L('خرجتي من الطريق', 'خرجت من الطريق'));
        else {
          const ok = inside(poly, lv.target) && lv.aligned(car.th);
          still = ok && car.v === 0 ? still + dt : 0;
          if (still > 0.5) end(true);
        }
      }
      draw();
    }

    function draw() {
      const { w, h } = dims, s = w / lv.W;
      ctx.save(); ctx.clearRect(0, 0, w, h); ctx.scale(s, s);
      ctx.fillStyle = '#4a5550'; ctx.fillRect(0, 0, lv.W, lv.H);                         // asphalt
      ctx.fillStyle = '#d9dfdb'; lv.walls.forEach(([x1, y1, x2, y2]) => ctx.fillRect(x1, y1, x2 - x1, y2 - y1)); // sidewalk
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 0.12;
      lv.lines.forEach(([x1, y1, x2, y2, dash]) => { ctx.setLineDash(dash ? [1.2, 1.2] : []); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); });
      ctx.setLineDash([]);
      const ok = inside(carPoly(car), lv.target) && lv.aligned(car.th);
      const [tx1, ty1, tx2, ty2] = lv.target;
      ctx.fillStyle = ok ? 'rgba(60, 203, 143, .3)' : 'rgba(226, 166, 43, .22)';
      ctx.strokeStyle = ok ? '#3ccb8f' : '#e2a62b'; ctx.lineWidth = 0.1; ctx.setLineDash([0.4, 0.3]);
      ctx.fillRect(tx1, ty1, tx2 - tx1, ty2 - ty1); ctx.strokeRect(tx1, ty1, tx2 - tx1, ty2 - ty1); ctx.setLineDash([]);
      lv.cars.forEach(([x1, y1, x2, y2, color]) => {
        ctx.save(); ctx.translate((x1 + x2) / 2, (y1 + y2) / 2);
        if (x2 - x1 > y2 - y1) ctx.rotate(Math.PI / 2);
        drawCar(ctx, color); ctx.restore();
      });
      // the player's car: centre is 2.1 m - rear overhang ahead of the rear axle
      const mid = CAR.len / 2 - CAR.rear;
      ctx.save(); ctx.translate(car.x + Math.sin(car.th) * mid, car.y - Math.cos(car.th) * mid); ctx.rotate(car.th);
      drawCar(ctx, '#0e6b4a', car.delta); ctx.restore();
      ctx.restore();
    }

    stop = loop(step);
    return {
      destroy() { stop(); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('resize', onResize); },
    };
  }

  /* ---------- hill start (side view) ----------
   * Clutch pedal: 100 = pressed down (engine free), 0 = released. Bite point between 70 and 35.
   * Engine: idle 850 rpm, stalls under 520. The slope pulls the car back at 1.4 m/s². */
  function hill(root, o) {
    const { ctx, size } = setup(root, 0.62);
    const ui = document.createElement('div');
    ui.className = 'game-ui';
    ui.innerHTML = `
      <label class="steer clutch" dir="ltr"><b>${o.L('الدبرياج', 'القابض')}</b><input type="range" min="0" max="100" value="100" dir="ltr" aria-label="${o.L('الدبرياج', 'القابض')}"><small><span>${o.L('مطلوق', 'محرر')}</span><span>${o.L('مزير', 'مضغوط')}</span></small></label>
      <div class="pedals three">
        <button class="pedal hb on" data-p="hb">${o.icon('flag', 18, 2.4)} ${o.L('فران اليد', 'فرامل اليد')}</button>
        <button class="pedal" data-p="gas">${o.icon('bolt', 18, 2.4)} ${o.L('البنزين', 'البنزين')}</button>
      </div>`;
    root.append(ui);
    const clutch = ui.querySelector('input');
    const hbBtn = ui.querySelector('[data-p="hb"]');
    const gas = holdButton(ui.querySelector('[data-p="gas"]'));
    const keys = {};
    const kd = (e) => { if (e.key === ' ') { keys.gas = true; e.preventDefault(); } if (e.key === 'ArrowDown') clutch.value = Math.min(100, +clutch.value + 5); if (e.key === 'ArrowUp') clutch.value = Math.max(0, +clutch.value - 5); if (e.key === 'h') toggleHb(); };
    const ku = (e) => { if (e.key === ' ') keys.gas = false; };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);

    let s, done, dims = size();
    const reset = () => { s = { pos: 0, v: 0, rpm: 850, hb: true, t: 0, back: 0, eSlow: 0 }; clutch.value = 100; hbBtn.classList.add('on'); done = false; };
    const toggleHb = () => { if (done) return; s.hb = !s.hb; hbBtn.classList.toggle('on', s.hb); };
    hbBtn.addEventListener('click', toggleHb);
    reset();
    const onResize = () => { dims = size(); };
    window.addEventListener('resize', onResize);
    const GOAL = 8;

    const end = (win, why) => {
      done = true;
      const stars = s.back < 0.05 && s.t < 14 ? 3 : s.back < 0.2 ? 2 : 1;
      if (win) o.onWin?.(stars);
      overlay(root, o, { win, stars, title: win ? o.L('مزيان!', 'أحسنت!') : why, text: '', retry: reset, next: o.next });
    };

    function step(dt) {
      if (!done) {
        s.t += dt;
        const e = clamp((70 - clutch.value) / 35, 0, 1);
        s.eSlow += (e - s.eSlow) * Math.min(1, dt / 0.3);   // where the clutch was a moment ago
        const wheel = Math.max(0, s.v) * 900;
        s.rpm += ((gas() || keys.gas ? 2800 : 850) - s.rpm) * 2.5 * dt;
        let drive = 0;
        if (e > 0) {
          s.rpm += (wheel - s.rpm) * e * 4 * dt;
          drive = (e * Math.max(0, s.rpm - wheel) / 1000) * 2.2;
        }
        let a = drive - 1.4 - (s.v ? 0.3 * Math.sign(s.v) : 0);
        if (s.hb) { s.v = 0; a = 0; }
        s.v += a * dt;
        s.pos += s.v * dt;
        if (s.pos < 0) s.back = Math.max(s.back, -s.pos);
        if (e - s.eSlow > 0.7 && s.v < 0.5) end(false, o.L('طلقتي الدبرياج بزربة', 'حررت القابض بسرعة'));
        else if (s.rpm < 520) end(false, o.L('طفات ليك الطوموبيل', 'توقف المحرك'));
        else if (s.pos < -0.5) end(false, o.L('رجعتي اللور', 'رجعت إلى الخلف'));
        else if (s.pos >= GOAL) end(true);
      }
      draw();
    }

    function draw() {
      const { w, h } = dims;
      const ang = 0.16, sc = w / 13;               // 13 m on screen, the slope is drawn a bit steeper than real
      ctx.clearRect(0, 0, w, h);
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#dff0e7'); sky.addColorStop(1, '#f6ecd2');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      // road line: from bottom-left going up to the right
      const x0 = sc * 1.2, y0 = h - sc * 1.1;
      const at = (d) => [x0 + d * sc * Math.cos(ang), y0 - d * sc * Math.sin(ang)];
      ctx.fillStyle = '#4a5550';
      ctx.beginPath(); const [ax, ay] = at(-3), [bx, by] = at(14); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx, h); ctx.lineTo(ax, h); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2; ctx.setLineDash([10, 10]);
      ctx.beginPath(); ctx.moveTo(ax, ay + 10); ctx.lineTo(bx, by + 10); ctx.stroke(); ctx.setLineDash([]);
      // goal flag
      const [gx, gy] = at(GOAL + 2.2);
      ctx.strokeStyle = '#0d1f17'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, gy - sc * 1.6); ctx.stroke();
      ctx.fillStyle = '#e2a62b'; ctx.beginPath(); ctx.moveTo(gx, gy - sc * 1.6); ctx.lineTo(gx + sc * 0.8, gy - sc * 1.35); ctx.lineTo(gx, gy - sc * 1.1); ctx.fill();
      // car (side view), rear at s.pos
      const [cx, cy] = at(s.pos);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-ang); ctx.scale(sc, sc);
      ctx.fillStyle = '#0e6b4a';
      roundRect(ctx, 0, -1.25, 4.2, 0.75, 0.25); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0.9, -1.2); ctx.lineTo(1.4, -1.75); ctx.lineTo(3.0, -1.75); ctx.lineTo(3.5, -1.2); ctx.fill();
      ctx.fillStyle = '#ffd27a'; ctx.fillRect(4.05, -1.12, 0.17, 0.22);   // headlight: the car faces up the hill
      ctx.fillStyle = '#e5484d'; ctx.fillRect(-0.02, -1.12, 0.14, 0.22);  // rear light
      ctx.fillStyle = 'rgba(15, 30, 40, .55)';
      ctx.beginPath(); ctx.moveTo(1.15, -1.25); ctx.lineTo(1.5, -1.65); ctx.lineTo(2.15, -1.65); ctx.lineTo(2.15, -1.25); ctx.fill();
      ctx.beginPath(); ctx.moveTo(2.3, -1.25); ctx.lineTo(2.3, -1.65); ctx.lineTo(2.9, -1.65); ctx.lineTo(3.25, -1.25); ctx.fill();
      ctx.fillStyle = '#1d2622';
      const rot = (s.pos / 0.3) % (Math.PI * 2);
      [0.9, 3.3].forEach((x) => {
        ctx.beginPath(); ctx.arc(x, -0.33, 0.33, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#c9cfcc'; ctx.lineWidth = 0.06; ctx.beginPath(); ctx.moveTo(x, -0.33); ctx.lineTo(x + Math.cos(rot) * 0.25, -0.33 + Math.sin(rot) * 0.25); ctx.stroke();
      });
      ctx.restore();
      // engine gauge, top left
      const gw = Math.min(150, w * 0.4), r = clamp(s.rpm / 3000, 0, 1);
      ctx.fillStyle = 'rgba(255,255,255,.85)'; roundRect(ctx, 12, 12, gw + 20, 42, 12); ctx.fill();
      ctx.fillStyle = 'rgba(13,31,23,.12)'; roundRect(ctx, 22, 34, gw, 10, 5); ctx.fill();
      ctx.fillStyle = s.rpm < 700 ? '#e5484d' : s.rpm > 2400 ? '#e2a62b' : '#1fa463'; roundRect(ctx, 22, 34, gw * r, 10, 5); ctx.fill();
      ctx.fillStyle = '#0d1f17'; ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(`${Math.round(s.rpm / 10) * 10} tr/min`, 22, 28);
      // progress
      ctx.textAlign = 'right'; ctx.fillText(`${Math.max(0, Math.min(GOAL, s.pos)).toFixed(1)} / ${GOAL} m`, w - 14, 28);
    }

    const stop = loop(step);
    return {
      destroy() { stop(); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('resize', onResize); },
    };
  }

  function mount(root, id, o) {
    root.innerHTML = '';
    return id === 'hill' ? hill(root, o) : parking(root, id, o);
  }

  window.DriveGame = { mount };
})();
