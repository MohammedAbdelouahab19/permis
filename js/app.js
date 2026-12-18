/* Permis B — prototype (vanilla JS).
 * Structure kept close to what the Flutter app will need:
 *   DATA    -> data/series.json (window.PERMIS_DATA)       => Flutter: assets + model classes
 *   SIGNS   -> data/signs.js   (window.PERMIS_SIGNS)       => Flutter: svg assets + Sign model
 *   LESSONS -> data/lessons.js (window.PERMIS_LESSONS)     => Flutter: json assets + Lesson model
 *   Store   -> localStorage wrapper (global keys)           => Flutter: shared_preferences
 *   P       -> per-profile storage ("permis.p.<id>.<key>")  => Flutter: one box per profile
 *   Stats   -> mastery / readiness computed from answers    => Flutter: a pure Dart service
 *   Nav     -> screen stack + browser history (back works)  => Flutter: Navigator
 *   Motion  -> page push / question step animations         => Flutter: PageRouteBuilder
 *   Views   -> one render function per screen               => Flutter: one Widget per screen
 */
(() => {
  'use strict';

  const CONFIG = {
    secondsPerQuestion: 30, // exam mode timer
    passRatio: 0.8,         // 32/40 like the real exam (overridden by series.json passMark/examSize)
    examSize: 40,
    signsQuizLength: 10,
    customExamLength: 20,
    weakBelow: 0.8,         // a category under 80% (the real pass mark) still needs work
    judgeFrom: 3,           // answers needed in a category before calling it weak
    enoughRatio: 0.5,       // share of a category to have tried before calling it good...
    enoughMin: 5,           // ...at least this many (or all of it, for tiny categories)...
    enoughMax: 30,          // ...and never more than this, however big the category is
    levelFrom: 30,          // questions tried before giving an overall level
    xpPerLevel: 200,
  };

  const DATA = window.PERMIS_DATA || { questions: [], series: [], categories: [], videos: [] };
  if (DATA.passMark && DATA.examSize) { CONFIG.passRatio = DATA.passMark / DATA.examSize; CONFIG.examSize = DATA.examSize; }
  const SIGNS = window.PERMIS_SIGNS || { groups: [], signs: [] };
  const LESSONS = window.PERMIS_LESSONS || [];
  const app = document.getElementById('app');

  /* ---------------- Store (never throws) ---------------- */
  const Store = {
    get(key, fallback) {
      try { const v = localStorage.getItem('permis.' + key); return v ? JSON.parse(v) : fallback; }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('permis.' + key, JSON.stringify(value)); } catch { /* private mode */ }
    },
    removePrefix(prefix) {
      try { Object.keys(localStorage).filter((k) => k.startsWith('permis.' + prefix)).forEach((k) => localStorage.removeItem(k)); }
      catch { /* ignore */ }
    },
  };

  /* ---------------- Profiles ---------------- */
  const AVATARS = [
    { id: 'car', e: '🚗', c: '#2448b8' }, { id: 'taxi', e: '🚕', c: '#e6a100' }, { id: 'moto', e: '🏍️', c: '#e8590c' },
    { id: 'bus', e: '🚌', c: '#0b9a55' }, { id: 'lion', e: '🦁', c: '#c77d1a' }, { id: 'fox', e: '🦊', c: '#d9480f' },
    { id: 'cat', e: '🐱', c: '#7048e8' }, { id: 'panda', e: '🐼', c: '#495057' }, { id: 'eagle', e: '🦅', c: '#8d5a3b' },
    { id: 'star', e: '⭐', c: '#f08c00' }, { id: 'rocket', e: '🚀', c: '#d6336c' }, { id: 'grad', e: '🎓', c: '#1c7ed6' },
  ];
  const getAvatar = (id) => AVATARS.find((a) => a.id === id) || AVATARS[0];
  const profiles = () => Store.get('profiles', []);
  const activeProfile = () => profiles().find((p) => p.id === Store.get('active', null)) || null;

  // Per-profile storage: everything about one person (scores, answers, history, lessons read).
  const P = {
    key: (k) => `p.${Store.get('active', 'none')}.${k}`,
    get(k, fallback) { return Store.get(P.key(k), fallback); },
    set(k, v) { Store.set(P.key(k), v); },
  };

  function saveProfile({ id, name, avatar }) {
    const list = profiles();
    if (id) {
      const p = list.find((x) => x.id === id);
      if (p) Object.assign(p, { name, avatar });
      Store.set('profiles', list);
      return id;
    }
    const pid = 'p' + Date.now().toString(36);
    list.push({ id: pid, name, avatar, created: Date.now() });
    Store.set('profiles', list);
    const first = list.length === 1;
    Store.set('active', pid);
    if (first) migrateLegacy();
    return pid;
  }

  // Data saved before profiles existed goes to the first profile.
  function migrateLegacy() {
    try {
      Object.keys(localStorage).forEach((k) => {
        const m = k.match(/^permis\.(stats\..+|lessons\.read|signs\.best)$/);
        if (m) { localStorage.setItem('permis.' + P.key(m[1]), localStorage.getItem(k)); localStorage.removeItem(k); }
      });
      ['permis.mistakes', 'permis.signs.mistakes'].forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
  }

  function deleteProfile(id) {
    Store.removePrefix(`p.${id}.`);
    const list = profiles().filter((p) => p.id !== id);
    Store.set('profiles', list);
    if (Store.get('active', null) === id) Store.set('active', list[0]?.id || null);
  }

  /* ---------------- Helpers ---------------- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const pct = (x) => Math.round(x * 100);
  const ytLink = (youtubeId, sec) => `https://www.youtube.com/watch?v=${youtubeId}&t=${Math.max(0, sec)}s`;
  const getSign = (id) => SIGNS.signs.find((s) => s.id === id);
  const getGroup = (id) => SIGNS.groups.find((g) => g.id === id);
  const getLesson = (id) => LESSONS.find((l) => l.id === id);
  const fr = (t) => `<span class="fr"><bdi>${esc(t)}</bdi></span>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtDate = (t) => new Date(t).toLocaleDateString('ar-MA', { day: 'numeric', month: 'short' });

  const ICONS = {
    tests: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2.5h6v3H9z"/><path d="m9 13 2 2 4-4"/>',
    book: '<path d="M4 19.5V5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2v0a2 2 0 0 0 2 2h14"/><path d="M9 7h7M9 11h5"/>',
    sign: '<path d="M12 3 2.5 20h19z"/><path d="M12 10v4.5M12 17.3v.2"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    redo: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    back: '<path d="m9 6 6 6-6 6"/>',
    fwd: '<path d="m15 6-6 6 6 6"/>',
    home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    fire: '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 .8 1.2 1.5 1.8 2.5 2C12 8 11 6 12 3z"/>',
  };
  const icon = (name, size = 22) => `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const avatarEl = (avatarId, cls = '') => { const a = getAvatar(avatarId); return `<span class="avatar ${cls}" style="--c:${a.c}" aria-hidden="true">${a.e}</span>`; };

  const topbar = (title, { act = 'back', iconName = 'back', label = 'رجوع', extra = '' } = {}) => `
    <header class="topbar">
      <button class="icon-btn" data-act="${act}" aria-label="${label}">${icon(iconName)}</button>
      <h1>${title}</h1>${extra}
    </header>`;

  /* ---------------- Theme (light by default) ---------------- */
  const THEMES = ['light', 'dark', 'auto'];
  const THEME_LABEL = { light: 'فاتح', dark: 'داكن', auto: 'تلقائي' };
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
  }
  applyTheme(Store.get('theme', 'light'));

  /* ---------------- Question bank (series questions + generated sign questions) ---------------- */
  // Every question has a category (topic); series are lists of 40 question ids.
  const VIDEOS = Object.fromEntries((DATA.videos || []).map((v) => [v.key, v]));
  const QBANK = (DATA.questions || []).map((q) => ({ ...q, uid: `q:${q.id}`, youtubeId: VIDEOS[q.video]?.youtubeId }));
  const QBY = Object.fromEntries(QBANK.map((q) => [q.id, q]));
  const SERIES = (DATA.series || []).map((s) => ({ ...s, qs: s.questions.map((id) => QBY[id]).filter(Boolean) }));
  const getSeries = (id) => SERIES.find((s) => s.id === id);
  const videoLabel = (keys) => keys.map((k) => VIDEOS[k]).filter(Boolean).map((v) => v.label || (v.number ? 'س' + v.number : '')).filter(Boolean).join('، ');

  function signOptions(s) {
    const ok = (x) => x.id !== s.id && x.name !== s.name && !(s.family && x.family === s.family); // never two signs with the same meaning
    const same = shuffle(SIGNS.signs.filter((x) => ok(x) && x.group === s.group)).slice(0, 2);
    const others = shuffle(SIGNS.signs.filter((x) => ok(x) && !same.includes(x)));
    return shuffle([s.id, ...same.concat(others).slice(0, 3).map((d) => d.id)]);
  }
  function signQuestion(s) {
    const opts = signOptions(s);
    return {
      uid: 's:' + s.id, signId: s.id, svg: s.svg, topic: 'sign:' + s.group,
      question: 'شنو كتعني هاد العلامة؟',
      answers: opts.map((id, k) => ({ n: k + 1, text: getSign(id).name })),
      correct: [opts.indexOf(s.id) + 1],
      explanation: s.desc,
    };
  }

  /* ---------------- Topics (what we measure the learner on) ---------------- */
  const TOPIC_LESSON = { priority: 'priority', speed: 'speed', overtaking: 'overtaking', parking: 'parking', lights: 'lights',
    infractions: 'points', driver: 'alcohol', safety: 'safety', vehicle: 'safety', admin: 'points' };
  const EXAM_TOPICS = (DATA.categories || []).map((c) => ({ ...c, lesson: TOPIC_LESSON[c.id] || null }));
  const ALL_TOPICS = [
    ...EXAM_TOPICS.map((t) => ({ ...t, kind: 'exam', uids: QBANK.filter((q) => q.topic === t.id).map((q) => q.uid) })),
    ...SIGNS.groups.map((g) => ({ id: 'sign:' + g.id, title: g.title, kind: 'sign', uids: SIGNS.signs.filter((s) => s.group === g.id).map((s) => 's:' + s.id) })),
  ].filter((t) => t.uids.length);
  const ALL_UIDS = [...QBANK.map((q) => q.uid), ...SIGNS.signs.map((s) => 's:' + s.id)];
  const getTopic = (id) => ALL_TOPICS.find((t) => t.id === id);

  /* ---------------- Recording answers ---------------- */
  function record(uid, ok) {
    const items = P.get('items', {});
    items[uid] = (items[uid] || []).concat(ok ? 1 : 0).slice(-5); // last 5 attempts per question
    P.set('items', items);
    P.set('xp', P.get('xp', 0) + (ok ? 10 : 2));
    P.set('answered', P.get('answered', 0) + 1);
    if (ok) P.set('correct', P.get('correct', 0) + 1);
    const days = P.get('days', []);
    if (!days.includes(today())) P.set('days', days.concat(today()).slice(-120));
  }

  function addHistory(entry) {
    P.set('history', P.get('history', []).concat({ at: Date.now(), ...entry }).slice(-60));
  }

  /* ---------------- Stats & readiness ---------------- */
  const itemMastery = (h) => (h && h.length ? avg(h.slice(-3)) : null);

  // How good is the learner in one category? A good level needs enough questions tried, not one lucky answer.
  const LEVEL_WORD = { none: 'ما جربتيش', start: 'عاد بديتي', weak: 'عيان', mid: 'متوسط', good: 'مزيان', top: 'ممتاز' };
  function topicLevel(mastery, seen, total, enough) {
    if (!seen) return 'none';
    if (seen < Math.min(CONFIG.judgeFrom, total)) return 'start';
    if (mastery < 0.5) return 'weak';
    if (mastery < CONFIG.weakBelow) return 'mid';
    if (seen < enough) return 'start';
    return mastery < 0.9 ? 'good' : 'top';
  }

  function topicStats() {
    const items = P.get('items', {});
    return ALL_TOPICS.map((t) => {
      const ms = t.uids.map((u) => itemMastery(items[u])).filter((m) => m != null);
      const total = t.uids.length;
      const seen = ms.length;
      const mastery = seen ? avg(ms) : null;
      const enough = Math.min(total, CONFIG.enoughMax, Math.max(CONFIG.enoughMin, Math.ceil(total * CONFIG.enoughRatio)));
      return { ...t, seen, total, mastery, enough, level: topicLevel(mastery, seen, total, enough) };
    });
  }
  const isWeak = (t) => t.level === 'weak' || t.level === 'mid';
  const isGood = (t) => t.level === 'good' || t.level === 'top';
  const weakTopics = (stats) => stats.filter(isWeak).sort((a, b) => a.mastery - b.mastery);

  function streak() {
    const days = new Set(P.get('days', []));
    let n = 0;
    const d = new Date();
    if (!days.has(d.toISOString().slice(0, 10))) d.setDate(d.getDate() - 1); // today not played yet: count from yesterday
    while (days.has(d.toISOString().slice(0, 10))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  const STATUS = {
    new: 'ما بديتيش', start: 'عاد بديتي', far: 'باقي عيان', progress: 'متوسط',
    track: 'غادي مزيان', close: 'قريب توجد', ready: 'راك مزيان، واجد',
  };
  const nQ = (n) => (n === 1 ? 'سؤال واحد' : n === 2 ? 'جوج أسئلة' : n <= 10 ? `${n} أسئلة` : `${n} سؤال`);
  const names = (list, n = 3) => list.slice(0, n).map((t) => `«${t.title}»`).join('، ');

  // The verdict comes from the categories: ready = a high score in every single one of them.
  function readiness() {
    const items = P.get('items', {});
    const exams = P.get('history', []).filter((h) => h.mode === 'exam' && h.total >= 10);
    const last5 = exams.slice(-5);
    const examAvg = last5.length ? avg(last5.map((h) => h.score / h.total)) : null;
    const tried = ALL_UIDS.filter((u) => items[u]);
    const seen = tried.length;
    const accuracy = seen ? avg(tried.map((u) => itemMastery(items[u]))) : 0;
    const read = P.get('lessons.read', []).filter((id) => getLesson(id)).length;

    const stats = topicStats();
    const weak = weakTopics(stats);
    const good = stats.filter(isGood);
    const pending = stats.filter((t) => t.level === 'none' || t.level === 'start'); // not enough answers to judge yet
    const value = pct(avg(stats.map((t) => (t.mastery ?? 0) * Math.min(1, t.seen / t.enough))));
    const examsLow = examAvg != null && examAvg < CONFIG.passRatio;

    let key, text;
    if (!seen) {
      key = 'new'; text = 'دوز أول امتحان باش نعرفو النيفو ديالك.';
    } else if (!weak.length && !pending.length && !examsLow) {
      key = 'ready'; text = 'كتجاوب مزيان فكاع الكاتيجوريات، وتقدر تفوت البيرمي. بالتوفيق!';
    } else if (seen < CONFIG.levelFrom) {
      key = 'start'; text = `باقي ليك ${nQ(CONFIG.levelFrom - seen)} باش نعطيوك النيفو ديالك.`;
    } else if (accuracy < 0.5) {
      key = 'far'; text = `خاصك تخدم مزيان. بدا بالدروس${weak.length ? `، ومن بعد تدرب على ${names(weak)}` : ''}.`;
    } else if (accuracy < 0.7) {
      key = 'progress'; text = weak.length ? `كتقدم، ولكن باقي خاصك تركز على ${names(weak)}.` : 'كتقدم، كمل على باقي الكاتيجوريات.';
    } else if (value >= 60 && weak.length <= 3) {
      key = 'close';
      text = weak.length ? `باقي ليك شوية! من الأحسن تريقل ${names(weak)} قبل ما تفوت البيرمي.`
        : pending.length ? `باقي ليك شوية! كمل الأسئلة ديال ${names(pending)}.`
        : `كاع الكاتيجوريات مزيانين. بقا ليك غير تطلع المعدل ديال الامتحانات لـ${pct(CONFIG.passRatio)}%.`;
    } else {
      key = 'track';
      text = weak.length ? `كتجاوب مزيان. من الأحسن تريقل ${names(weak)}، وكمل الكاتيجوريات الآخرين.`
        : 'كتجاوب مزيان. كمل باقي الكاتيجوريات باش نتأكدو من النيفو ديالك.';
    }

    const needs = [];
    weak.slice(0, 4).forEach((t) => needs.push({ lvl: t.level, text: `من الأحسن تريقل «${t.title}»: عندك ${pct(t.mastery)}%، والهدف ${pct(CONFIG.weakBelow)}%.`, act: 'practice', id: t.id, btn: 'تدرب' }));
    pending.slice().sort((a, b) => (b.enough - b.seen) - (a.enough - a.seen)).slice(0, 3)
      .forEach((t) => needs.push({ lvl: t.level, text: `كمل «${t.title}»: باقي ${nQ(t.enough - t.seen)} باش نعرفو النيفو ديالك.`, act: 'practice', id: t.id, btn: 'تدرب' }));
    if (examsLow) needs.push({ lvl: 'mid', text: `طلع المعدل ديال الامتحانات بالوقت لـ${pct(CONFIG.passRatio)}% (دابا ${pct(examAvg)}%).`, act: 'tests', btn: 'امتحان' });
    else if (exams.length < 3) needs.push({ lvl: 'start', text: exams.length ? 'دوز امتحانات آخرين بالوقت باش تتأكد.' : 'دوز امتحان كامل بالوقت باش تولف.', act: 'tests', btn: 'امتحان' });
    if (read < LESSONS.length) needs.push({ lvl: 'start', text: `قريتي ${read} من ${LESSONS.length} دروس. كمل الباقي.`, act: 'lessons', btn: 'الدروس' });

    return { key, value, label: STATUS[key], text, needs, exams, examAvg, accuracy, seen, stats, weak, good, pending, read };
  }

  const level = (xp) => ({ n: Math.floor(xp / CONFIG.xpPerLevel) + 1, progress: (xp % CONFIG.xpPerLevel) / CONFIG.xpPerLevel });

  /* ---------------- Motion ----------------
   * forward/back : the old page slides out while the new one slides in (RTL: the next page comes from the left)
   * step/step-back : same screen, next question/lesson/sign: only the content moves, the bars stay
   */
  const phone = app.parentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Follows the device setting until the user picks one in the app. Without full motion, pages only cross-fade.
  const fullMotion = () => Store.get('motion', null) ?? !reducedMotion.matches;
  const canAnimate = () => typeof app.animate === 'function' && !document.hidden;
  const applyMotion = () => { document.documentElement.dataset.motion = fullMotion() ? 'full' : 'soft'; };
  applyMotion();
  reducedMotion.addEventListener?.('change', applyMotion);
  const EASE = 'cubic-bezier(.32, .72, 0, 1)';
  let leaving = null;

  // Moves the current page into a frozen, clipped layer that keeps exactly what was on screen.
  function detachPage() {
    leaving?.remove();
    const layer = document.createElement('div');
    layer.className = 'page-out';
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    const page = document.createElement('div');
    page.style.minHeight = app.offsetHeight + 'px';
    const oldTop = phone.getBoundingClientRect().top;
    page.append(...app.childNodes);
    layer.append(page);
    return { layer, oldTop };
  }

  function slidePages({ layer, oldTop }, dir) {
    const top = phone.getBoundingClientRect().top; // after the new page is in and scrolled
    const y = Math.max(0, top, oldTop);            // where the layer starts in the window
    layer.style.top = (y - top) + 'px';
    layer.style.height = (window.innerHeight - y) + 'px';
    phone.append(layer);
    layer.scrollTop = y - oldTop;
    leaving = layer;
    const full = fullMotion();
    const from = dir === 'forward' ? -100 : 100;
    const opts = full ? { duration: 420, easing: EASE } : { duration: 220, easing: 'ease-out' };
    const shown = { transform: 'none', opacity: 1 };
    const away = (x) => (full ? { transform: `translate3d(${x}%, 0, 0)`, opacity: 1 } : { transform: 'none', opacity: 0 });
    app.animate([away(from), shown], opts);
    const out = layer.animate([shown, away(-from)], { ...opts, fill: 'forwards' });
    out.onfinish = () => { layer.remove(); if (leaving === layer) leaving = null; };
  }

  function stepContent(dir, oldProgress) {
    const x = !fullMotion() ? 0 : dir === 'step' ? -36 : 36;
    [...app.children].filter((el) => !el.matches('.topbar, .keypad')).forEach((el) => {
      el.animate([{ transform: `translate3d(${x}px, 0, 0)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: EASE });
    });
    const bar = app.querySelector('.progress > i');
    if (bar && oldProgress && fullMotion()) bar.animate([{ width: oldProgress }, { width: bar.style.width }], { duration: 400, easing: EASE });
  }

  /* ---------------- Navigation (screen stack synced with browser history) ---------------- */
  let state = activeProfile() ? { screen: 'home' } : { screen: 'profile-form', first: true, draft: { avatar: 'car' } };
  let stack = [];
  let goingHome = false;
  let timerId = null;
  history.scrollRestoration = 'manual'; // we restore it ourselves, in step with the animation
  history.replaceState({ d: 0 }, '');

  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

  function go(next, replace = false) {
    stopTimer();
    if (!replace) { state.scrollY = window.scrollY; stack.push(state); history.pushState({ d: stack.length }, ''); }
    state = next;
    render('forward');
  }
  function back() { if (stack.length) history.back(); else goHome(); }
  function goHome() {
    stopTimer();
    if (!stack.length) { state = { screen: 'home' }; render('back'); return; }
    goingHome = true;
    history.go(-stack.length);
  }
  function resetTo(next) { stopTimer(); stack = []; history.replaceState({ d: 0 }, ''); state = next; render('forward'); }
  window.addEventListener('popstate', (e) => {
    stopTimer();
    const motion = e.hasUAVisualTransition ? 'none' : 'back'; // the phone's own swipe-back already animated it
    if (goingHome) { goingHome = false; stack = []; state = activeProfile() ? { screen: 'home' } : { screen: 'profile-form', first: true, draft: { avatar: 'car' } }; render(motion); return; }
    if (!stack.length) { render(); return; }
    if (state.screen === 'quiz' && !state.leaving && !confirm('بغيتي تخرج من الامتحان؟')) {
      history.pushState({ d: stack.length }, '');
      render();
      return;
    }
    state = stack.pop();
    render(motion, state.scrollY || 0);
  });

  /* ---------------- Quiz engine (series, custom, topic, mistakes) ---------------- */
  function launchQuiz(questions, mode, source, title, replace = false) {
    if (!questions.length) return;
    go({
      screen: 'quiz', source, title, mode, questions,
      index: 0,
      selection: [],
      answers: {},        // uid -> { chosen:[], ok:bool, timedOut:bool }
      revealed: false,    // training: feedback visible
      timeLeft: CONFIG.secondsPerQuestion,
    }, replace);
  }

  function startSeries(seriesId, mode, replace = false) {
    let qs = getSeries(seriesId).qs.slice();
    if (Store.get('shuffle', false)) qs = shuffle(qs);
    launchQuiz(qs, mode, { type: 'series', seriesId }, getSeries(seriesId).title, replace);
  }

  // Series made of one category (type of question): up to 40 random questions of that type.
  function startCategory(id, mode, replace = false) {
    const t = getTopic(id);
    const qs = shuffle(QBANK.filter((q) => q.topic === id)).slice(0, CONFIG.examSize);
    launchQuiz(qs, mode, { type: 'category', id }, `سلسلة: ${t.title}`, replace);
  }

  // Custom exam: wrong answers first, then weak topics, then never-tried questions.
  function buildCustom() {
    const items = P.get('items', {});
    const tm = Object.fromEntries(topicStats().map((t) => [t.id, t.mastery ?? 0.5]));
    const scored = [
      ...QBANK.map((q) => ({ uid: q.uid, topic: q.topic, make: () => q })),
      ...SIGNS.signs.map((s) => ({ uid: 's:' + s.id, topic: 'sign:' + s.group, make: () => signQuestion(s) })),
    ].map((c) => {
      const h = items[c.uid];
      const m = itemMastery(h);
      let p;
      if (m == null) p = 0.55 + (1 - tm[c.topic]) * 0.2;                 // never tried
      else p = (1 - m) * 0.7 + (h.at(-1) === 0 ? 0.5 : 0) + (1 - tm[c.topic]) * 0.3; // weak / wrong
      return { ...c, p: p + Math.random() * 0.08, wrong: h && h.at(-1) === 0, fresh: !h };
    }).sort((a, b) => b.p - a.p).slice(0, CONFIG.customExamLength);
    return { picks: scored, questions: shuffle(scored.map((c) => c.make())) };
  }

  function needFirst(list, uidOf) {
    const items = P.get('items', {});
    const rank = (x) => { const h = items[uidOf(x)]; return !h ? 0 : h.at(-1) === 0 ? 1 : 2; };
    return shuffle(list).sort((a, b) => rank(a) - rank(b));
  }

  function practiceTopic(id, replace = false) {
    const t = getTopic(id);
    if (!t) return;
    if (t.kind === 'sign') { startSignsQuiz(SIGNS.signs.filter((s) => 'sign:' + s.group === id), replace); return; }
    let qs = shuffle(needFirst(QBANK.filter((q) => q.topic === id), (q) => q.uid).slice(0, 20));
    if (id === 'signs') qs = qs.concat(shuffle(SIGNS.signs).slice(0, 5).map(signQuestion));
    launchQuiz(qs, 'train', { type: 'topic', id }, `تدريب: ${t.title}`, replace);
  }

  function mistakeQuestions() {
    const items = P.get('items', {});
    const wrong = new Set(Object.keys(items).filter((u) => items[u].at(-1) === 0));
    return {
      questions: QBANK.filter((q) => wrong.has(q.uid)),
      signs: SIGNS.signs.filter((s) => wrong.has('s:' + s.id)),
    };
  }

  const currentQ = () => state.questions[state.index];

  function toggle(n) {
    if (state.screen !== 'quiz' || state.revealed) return;
    const q = currentQ();
    if (!q.answers.some((a) => a.n === n)) return;
    const s = state.selection;
    state.selection = s.includes(n) ? s.filter((x) => x !== n) : [...s, n].sort();
    updateSelectionUI();
  }

  function clearSelection() {
    if (state.screen !== 'quiz' || state.revealed) return;
    state.selection = [];
    updateSelectionUI();
  }

  function validate(timedOut = false) {
    if (state.screen !== 'quiz' || state.revealed) return;
    const q = currentQ();
    const chosen = state.selection.slice();
    const ok = sameSet(chosen, q.correct);
    state.answers[q.uid] = { chosen, ok, timedOut };
    record(q.uid, ok);
    stopTimer();
    if (state.mode === 'train') { state.revealed = true; render('reveal'); }
    else next();
  }

  function next() {
    stopTimer();
    if (state.index < state.questions.length - 1) {
      state.index++;
      state.selection = [];
      state.revealed = false;
      state.timeLeft = CONFIG.secondsPerQuestion;
      render('step');
    } else {
      finish();
    }
  }

  function finish() {
    stopTimer();
    const total = state.questions.length;
    const score = state.questions.filter((q) => state.answers[q.uid]?.ok).length;
    const src = state.source;
    if (src.type === 'series' && total === getSeries(src.seriesId).qs.length) {
      const key = `stats.${src.seriesId}.${state.mode}`;
      const prev = P.get(key, { best: null, attempts: 0, last: null });
      P.set(key, { best: Math.max(prev.best ?? 0, score), attempts: prev.attempts + 1, last: score });
    }
    addHistory({ kind: src.type, mode: state.mode, title: state.title, score, total });
    go({ ...state, screen: 'results', score, total }, true);
  }

  function restartQuiz() {
    const s = state.source;
    if (s.type === 'series') startSeries(s.seriesId, state.mode, true);
    else if (s.type === 'custom') launchQuiz(buildCustom().questions, state.mode, s, state.title, true);
    else if (s.type === 'topic') practiceTopic(s.id, true);
    else if (s.type === 'category') startCategory(s.id, state.mode, true);
    else launchQuiz(shuffle(state.questions), state.mode, s, state.title, true);
  }

  /* ---------------- Signs quiz (tap to answer) ---------------- */
  function startSignsQuiz(pool, replace = false) {
    if (!pool.length) return;
    const full = pool.length === SIGNS.signs.length;
    const list = full ? shuffle(pool) : needFirst(pool, (s) => 's:' + s.id);
    const items = shuffle(list.slice(0, CONFIG.signsQuizLength)).map((s) => ({ id: s.id, options: signOptions(s) }));
    go({ screen: 'signs-quiz', poolIds: pool.map((s) => s.id), full, items, index: 0, picked: null, results: [] }, replace);
  }

  function pickSign(id) {
    if (state.screen !== 'signs-quiz' || state.picked) return;
    const item = state.items[state.index];
    const ok = id === item.id;
    state.picked = id;
    state.results.push({ id: item.id, ok });
    record('s:' + item.id, ok);
    render('reveal');
  }

  function nextSign() {
    if (state.screen !== 'signs-quiz' || !state.picked) return;
    if (state.index < state.items.length - 1) { state.index++; state.picked = null; render('step'); return; }
    const score = state.results.filter((r) => r.ok).length;
    if (state.full) P.set('signs.best', Math.max(P.get('signs.best', 0) ?? 0, score));
    addHistory({ kind: 'signs', mode: 'quiz', title: 'امتحان العلامات', score, total: state.items.length });
    go({ ...state, screen: 'signs-result', score, total: state.items.length }, true);
  }

  /* ---------------- Render ---------------- */
  const VIEWS = {
    home: viewHome,
    tests: viewTests,
    quiz: viewQuiz,
    results: viewResults,
    review: viewReview,
    lessons: viewLessons,
    lesson: viewLesson,
    signs: viewSigns,
    'sign-group': viewSignGroup,
    sign: viewSign,
    'signs-quiz': viewSignsQuiz,
    'signs-result': viewSignsResult,
    mistakes: viewMistakes,
    settings: viewSettings,
    profile: viewProfile,
    'profile-form': viewProfileForm,
    profiles: viewProfiles,
    custom: viewCustom,
    category: viewCategory,
  };

  // kind: 'forward' | 'back' | 'step' | 'step-back' | 'none' (new page, no motion) | 'reveal' | undefined (refresh in place)
  function render(kind, scrollY = 0) {
    stopTimer();
    if (!activeProfile() && state.screen !== 'profile-form') state = { screen: 'profile-form', first: true, draft: { avatar: 'car' } };
    const html = (VIEWS[state.screen] || viewHome)();
    const slide = (kind === 'forward' || kind === 'back') && app.hasChildNodes() && canAnimate();
    const step = (kind === 'step' || kind === 'step-back') && canAnimate();
    const oldProgress = step && app.querySelector('.progress > i')?.style.width;
    const old = slide ? detachPage() : null;
    app.innerHTML = html;
    app.classList.toggle('fill-in', kind === 'forward'); // rings and bars fill up on a new page only
    if (state.screen === 'quiz' && state.mode === 'exam' && !state.revealed) startTimer();
    if (kind && kind !== 'reveal') window.scrollTo(0, scrollY);
    if (slide) slidePages(old, kind);
    if (step) stepContent(kind, oldProgress);
    if (kind === 'reveal') app.querySelector('.feedback')?.scrollIntoView({ block: 'nearest', behavior: fullMotion() ? 'smooth' : 'auto' });
  }

  /* ---------------- Small components ---------------- */
  function ring(value, { size = 'md', cls = '' } = {}) {
    const C = 2 * Math.PI * 42;
    return `
      <div class="ring ring-${size} ${cls}" role="img" aria-label="${value}%">
        <svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="42"/>
          <circle class="bar" cx="50" cy="50" r="42" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - value / 100)).toFixed(1)}"/></svg>
        <b>${value}<small>%</small></b>
      </div>`;
  }
  const statusPill = (r) => `<span class="pill s-${r.key}">${r.label}</span>`;

  function masteryRow(t) {
    const m = t.mastery, lvl = t.level;
    const left = t.enough - t.seen;
    const note = lvl === 'none' ? 'ضغط باش تبدا'
      : isWeak(t) ? 'من الأحسن تريقل هادي · ضغط باش تتدرب'
      : lvl === 'start' ? `باقي ${nQ(left)} باش نعرفو النيفو`
      : 'كمل هكا';
    return `
      <button class="mastery" data-act="practice" data-id="${esc(t.id)}">
        <span class="m-head"><b>${esc(t.title)}</b><span class="m-val lvl-${lvl}">${m == null ? '' : pct(m) + '% · '}${LEVEL_WORD[lvl]}</span></span>
        <span class="m-track"><i class="lvl-${lvl}" style="width:${m == null ? 0 : Math.max(3, pct(m))}%"></i><em style="inset-inline-start:${pct(CONFIG.weakBelow)}%"></em></span>
        <small>جربتي ${t.seen}/${t.total} · ${note}</small>
      </button>`;
  }
  // What needs work comes first.
  const LEVEL_ORDER = ['weak', 'mid', 'start', 'none', 'good', 'top'];
  const byNeed = (a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || (a.mastery ?? 0) - (b.mastery ?? 0);

  const tally = (r) => `
    <div class="tally" role="list" aria-label="الكاتيجوريات على حساب النيفو">
      ${[['good', 'مزيان', r.good.length], ['mid', 'متوسط', r.weak.filter((t) => t.level === 'mid').length],
        ['weak', 'عيان', r.weak.filter((t) => t.level === 'weak').length], ['start', 'باقي', r.pending.length]]
        .map(([l, w, n]) => `<span role="listitem" class="t-${l}${n ? '' : ' zero'}"><b>${n}</b>${w}</span>`).join('')}
    </div>`;

  /* ---------------- Home: pick a category ---------------- */
  function viewHome() {
    const me = activeProfile();
    const xp = P.get('xp', 0);
    const r = readiness();
    const nQuestions = QBANK.length;
    const mistakes = (() => { const m = mistakeQuestions(); return m.questions.length + m.signs.length; })();
    const signsBest = P.get('signs.best', null);
    const tip = r.text;

    const tiles = [
      { act: 'tests', ic: 'tests', c: '#2448b8', title: 'الامتحانات', sub: 'Séries / Tests', meta: `${SERIES.length} سلسلة · ${nQuestions} سؤال · ${EXAM_TOPICS.length} أنواع`, primary: true },
      { act: 'custom', ic: 'target', c: '#d6336c', title: 'امتحان مخصص', sub: 'Examen personnalisé', meta: r.weak.length ? `${r.weak.length} نقاط ضعف` : 'على حساب المستوى ديالك' },
      { act: 'lessons', ic: 'book', c: '#0b9a55', title: 'الدروس', sub: 'Cours', meta: `${r.read}/${LESSONS.length} درس مقروء` },
      { act: 'signs', ic: 'sign', c: '#e8590c', title: 'علامات المرور', sub: 'Les plaques', meta: `${SIGNS.signs.length} علامة` },
      { act: 'signs-quiz', ic: 'bolt', c: '#7048e8', title: 'امتحان العلامات', sub: 'Quiz plaques', meta: signsBest != null ? `أحسن نتيجة ${signsBest}/${CONFIG.signsQuizLength}` : `${CONFIG.signsQuizLength} أسئلة سريعة` },
      { act: 'mistakes', ic: 'redo', c: '#c2255c', title: 'أخطائي', sub: 'Mes erreurs', meta: mistakes ? `${mistakes} للمراجعة` : 'ما كاين حتى غلط' },
      { act: 'profile', ic: 'user', c: '#1c7ed6', title: 'الملف ديالي', sub: 'Mon profil', meta: `${xp} نقطة · المستوى ${level(xp).n}` },
    ].map((t) => `
      <button class="tile${t.primary ? ' primary' : ''}" style="--c:${t.c}" data-act="${t.act}">
        <span class="tile-icon">${icon(t.ic, 26)}</span>
        <span class="tile-text"><b>${t.title}</b>${fr(t.sub)}<span class="meta">${t.meta}</span></span>
        ${t.primary ? `<span class="tile-go">${icon('fwd')}</span>` : ''}
      </button>`).join('');

    return `
      <header class="home-head">
        <div class="brand-row">
          <button class="me" data-act="profile" aria-label="الملف ديالي">
            ${avatarEl(me.avatar, 'md')}
            <span><b>مرحبا، ${esc(me.name)} 👋</b><small>⭐ ${xp} نقطة · المستوى ${level(xp).n}</small></span>
          </button>
          <span class="grow"></span>
          <button class="icon-btn" data-act="profiles" aria-label="بدل الملف" title="بدل الملف">${icon('users')}</button>
          <button class="icon-btn" data-act="settings" aria-label="الإعدادات" title="الإعدادات">${icon('sliders')}</button>
        </div>
      </header>
      <section class="content home-body">
        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow">
            <span class="ready-top"><b>الجاهزية للامتحان</b>${statusPill(r)}</span>
            <small>${esc(tip)}</small>
          </span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">ختار القسم</h2>
        <nav class="tiles" aria-label="الأقسام">${tiles}</nav>
      </section>`;
  }

  /* ---------------- Profile: create / edit ---------------- */
  function viewProfileForm() {
    const d = state.draft;
    const a = getAvatar(d.avatar);
    return `
      ${state.first ? '' : topbar(d.id ? 'تعديل الملف' : 'ملف جديد')}
      <section class="content profile-form ${state.first ? 'first' : ''}">
        ${state.first ? `
          <div class="welcome">
            <span class="logo">${getSign('yield')?.svg || ''}</span>
            <h1>مرحبا بيك فـ Permis B</h1>
            <p>صاوب الملف ديالك باش نتبعو النتائج ديالك، نعرفو نقاط الضعف، ونقولو ليك إمتى توجد للامتحان.</p>
          </div>` : ''}
        <div class="card form-card">
          <div class="avatar-preview" id="avPreview" style="--c:${a.c}">${a.e}</div>
          <label class="field">
            <span>سميتك</span>
            <input id="pName" type="text" maxlength="20" autocomplete="off" placeholder="مثلا: ياسين" value="${esc(d.name || '')}">
            <em class="field-error" id="pErr" hidden>كتب السمية ديالك</em>
          </label>
          <div class="field"><span>ختار أيقونة</span>
            <div class="avatar-grid" role="radiogroup" aria-label="الأيقونة">
              ${AVATARS.map((x) => `<button class="avatar-opt" role="radio" style="--c:${x.c}" data-act="pick-avatar" data-id="${x.id}" aria-checked="${x.id === d.avatar}">${x.e}</button>`).join('')}
            </div>
          </div>
          <button class="btn btn-primary btn-block" data-act="save-profile">${d.id ? 'حفظ التعديلات' : 'صاوب الملف وبدا'}</button>
        </div>
      </section>`;
  }

  function saveProfileFromForm() {
    const input = document.getElementById('pName');
    const name = input.value.trim();
    if (!name) { input.classList.add('invalid'); document.getElementById('pErr').hidden = false; input.focus(); return; }
    const editing = state.draft.id;
    saveProfile({ id: editing, name, avatar: state.draft.avatar });
    if (editing) back();
    else resetTo({ screen: 'home' });
  }

  /* ---------------- Profile: switcher ---------------- */
  function viewProfiles() {
    const active = Store.get('active', null);
    const list = profiles().map((p) => {
      const xp = Store.get(`p.${p.id}.xp`, 0);
      return `
      <button class="list-item profile-item ${p.id === active ? 'is-active' : ''}" data-act="switch-profile" data-id="${esc(p.id)}">
        ${avatarEl(p.avatar, 'md')}
        <span class="grow"><b>${esc(p.name)}</b><small>⭐ ${xp} نقطة · المستوى ${level(xp).n}</small></span>
        ${p.id === active ? `<span class="pill s-ready">${icon('check', 14)} مفعل</span>` : `<span class="chev">${icon('fwd', 20)}</span>`}
      </button>`;
    }).join('');
    return `
      ${topbar('الملفات')}
      <section class="content">
        <p class="lead muted">كل ملف هو شخص بوحدو: النتائج، الأخطاء والتقدم ديالو منفصلين.</p>
        <div class="list">${list}</div>
        <button class="btn btn-ghost btn-block dashed" data-act="new-profile">${icon('plus', 18)} زيد ملف جديد</button>
      </section>`;
  }

  /* ---------------- Profile: dashboard ---------------- */
  function viewProfile() {
    const me = activeProfile();
    const xp = P.get('xp', 0);
    const lv = level(xp);
    const r = readiness();
    const answered = P.get('answered', 0);
    const correct = P.get('correct', 0);
    const passed = r.exams.filter((h) => h.score / h.total >= CONFIG.passRatio).length;
    const examStats = r.stats.filter((t) => t.kind === 'exam').sort(byNeed);
    const signStats = r.stats.filter((t) => t.kind === 'sign').sort(byNeed);
    const recent = r.exams.slice(-10);
    const a = getAvatar(me.avatar);

    const chart = recent.length ? `
      <div class="hist" role="list" aria-label="نتائج آخر الامتحانات">
        <span class="hist-line" style="bottom:${pct(CONFIG.passRatio)}%"><i>${pct(CONFIG.passRatio)}% باش تنجح</i></span>
        ${recent.map((h, i) => {
          const v = pct(h.score / h.total);
          const ok = v >= pct(CONFIG.passRatio);
          const label = i === recent.length - 1 ? `<span class="hval">${v}%</span>` : ''; // label only the latest bar
          return `<button class="hbar ${ok ? 'ok' : 'bad'}" role="listitem" style="--h:${Math.max(4, v)}%" data-tip="${fmtDate(h.at)} · ${h.score}/${h.total} (${v}%)" aria-label="${fmtDate(h.at)}: ${h.score} من ${h.total}">${label}<i></i></button>`;
        }).join('')}
      </div>
      <p class="muted small chart-note">آخر ${recent.length} امتحانات بالوقت · ضغط على عمود باش تشوف التفاصيل.</p>` : `
      <div class="empty-mini">ما دوزتي حتى امتحان بالوقت. <button class="link" data-act="tests">دوز أول امتحان ←</button></div>`;

    return `
      ${topbar('الملف ديالي', { extra: `<button class="icon-btn" data-act="edit-profile" aria-label="تعديل الملف">${icon('edit')}</button>` })}
      <section class="content">
        <div class="card profile-hero" style="--c:${a.c}">
          ${avatarEl(me.avatar, 'lg')}
          <div class="grow">
            <h2>${esc(me.name)}</h2>
            <div class="xp-row"><span>⭐ ${xp} نقطة</span><span>المستوى ${lv.n}</span></div>
            <div class="xp-track" role="progressbar" aria-valuenow="${pct(lv.progress)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct(lv.progress)}%"></i></div>
            <small class="muted">${CONFIG.xpPerLevel - (xp % CONFIG.xpPerLevel)} نقطة للمستوى ${lv.n + 1}</small>
          </div>
        </div>

        <div class="card readiness s-${r.key}">
          <div class="readiness-top">
            ${ring(r.value, { size: 'lg' })}
            <div class="grow">
              <small class="muted">واش تقدر تفوت البيرمي؟</small>
              <div>${statusPill(r)}</div>
              <p>${esc(r.text)}</p>
            </div>
          </div>
          <h3>النيفو ديالك ف${r.stats.length} كاتيجوري</h3>
          ${tally(r)}
          ${r.needs.length ? `
          <h3>${r.key === 'ready' ? 'باش تزيد تحسن' : 'شنو خاصك تريقل'}</h3>
          <ul class="needs">
            ${r.needs.map((n) => `<li><span class="dot lvl-${n.lvl}"></span><span class="grow">${esc(n.text)}</span>${n.act ? `<button class="btn btn-ghost btn-sm" data-act="${n.act}" ${n.id ? `data-id="${esc(n.id)}"` : ''}>${n.btn}</button>` : ''}</li>`).join('')}
          </ul>` : ''}
        </div>

        <div class="kpis">
          <div class="kpi"><b>${r.exams.length}</b><span>امتحانات بالوقت</span></div>
          <div class="kpi"><b>${passed}</b><span>نجحتي فيهم</span></div>
          <div class="kpi"><b>${r.examAvg == null ? '—' : pct(r.examAvg) + '%'}</b><span>معدل آخر 5</span></div>
          <div class="kpi"><b>${answered ? pct(correct / answered) + '%' : '—'}</b><span>دقة الأجوبة</span></div>
          <div class="kpi"><b>${r.seen}<small>/${ALL_UIDS.length}</small></b><span>أسئلة جربتيها</span></div>
          <div class="kpi"><b>${icon('fire', 16)} ${streak()}</b><span>أيام متتالية</span></div>
        </div>

        <h2 class="section-title">تطور النتائج</h2>
        <div class="card">${chart}</div>

        <h2 class="section-title">نقاط الضعف</h2>
        <div class="card weak-card">
          ${r.weak.length ? `
            <div class="chips">${r.weak.slice(0, 5).map((t) => `<button class="chip" data-act="practice" data-id="${esc(t.id)}">${esc(t.title)} <b>${pct(t.mastery)}%</b></button>`).join('')}</div>
            <p class="muted small">هادو الكاتيجوريات اللي فيهم أقل من ${pct(CONFIG.weakBelow)}% ديال الأجوبة الصحيحة.</p>`
          : `<p class="muted small">${r.seen ? 'ما عندك حتى نقطة ضعف واضحة دابا. كمل هكا! 💪' : 'جاوب على شي أسئلة باش نعرفو نقاط الضعف ديالك.'}</p>`}
          <button class="btn btn-primary btn-block" data-act="custom">${icon('target', 18)} امتحان مخصص لنقاط الضعف</button>
        </div>

        <h2 class="section-title">كاتيجوريات الأسئلة</h2>
        <div class="card mastery-list">${examStats.map(masteryRow).join('')}</div>

        <h2 class="section-title">كاتيجوريات العلامات</h2>
        <div class="card mastery-list">${signStats.map(masteryRow).join('')}</div>

        <div class="actions">
          <button class="btn btn-ghost" data-act="profiles">${icon('users', 18)} بدل الملف</button>
          <button class="btn btn-ghost text-bad" data-act="delete-profile">${icon('trash', 18)} مسح الملف</button>
        </div>
      </section>`;
  }

  /* ---------------- Custom exam intro ---------------- */
  function viewCustom() {
    const r = readiness();
    const { picks } = state.build;
    const wrong = picks.filter((p) => p.wrong).length;
    const fresh = picks.filter((p) => p.fresh).length;
    const signs = picks.filter((p) => p.uid.startsWith('s:')).length;
    return `
      ${topbar('امتحان مخصص')}
      <section class="content">
        <div class="card custom-hero">
          <span class="tile-icon" style="--c:#d6336c">${icon('target', 28)}</span>
          <h2>مركز على نقاط الضعف ديالك</h2>
          <p class="muted">${picks.length} سؤال مختارين على حساب الأجوبة ديالك: اللي غلطتي فيهم اللول، من بعد المواضيع الضعيفة، والأسئلة اللي مازال ما شفتيهمش.</p>
          <div class="kpis three">
            <div class="kpi"><b>${wrong}</b><span>غلطتي فيهم</span></div>
            <div class="kpi"><b>${fresh}</b><span>جداد عليك</span></div>
            <div class="kpi"><b>${signs}</b><span>علامات</span></div>
          </div>
          ${r.weak.length ? `<div class="chips">${r.weak.slice(0, 4).map((t) => `<span class="chip static">${esc(t.title)} <b>${pct(t.mastery)}%</b></span>`).join('')}</div>` : ''}
        </div>
        <div class="modes">
          <button class="btn btn-primary mode-btn" data-act="start-custom" data-mode="exam">امتحان<small>${CONFIG.secondsPerQuestion} ثانية لكل سؤال</small></button>
          <button class="btn btn-ghost mode-btn" data-act="start-custom" data-mode="train">تدريب<small>التصحيح والشرح مباشرة</small></button>
        </div>
        <p class="muted small center">الامتحان بالوقت كيتحسب فالجاهزية ديالك للامتحان.</p>
      </section>`;
  }

  /* ---------------- Tests (series list) ---------------- */
  function viewTests() {
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const need = Math.round(CONFIG.examSize * CONFIG.passRatio);
    const rows = SERIES.map((s, i) => {
      const ex = P.get(`stats.${s.id}.exam`, { best: null, attempts: 0 });
      const tr = P.get(`stats.${s.id}.train`, { best: null, attempts: 0 });
      const n = s.qs.length;
      const state = ex.best == null ? '' : ex.best >= Math.round(n * CONFIG.passRatio) ? 'passed' : 'failed';
      return `
      <article class="series-row ${state}">
        <span class="num">${i + 1}</span>
        <div class="grow">
          <b>${esc(s.title)}</b>
          <small>${n} سؤال${s.videos?.length ? ` · ${esc(videoLabel(s.videos))}` : ` · ${new Set(s.qs.map((q) => q.topic)).size} نوع`}${ex.best != null ? ` · أحسن نتيجة <span class="lvl-text ${state === 'passed' ? 'good' : 'weak'}">${ex.best}/${n}</span>` : ''}${ex.attempts + tr.attempts ? ` · ${ex.attempts + tr.attempts} محاولات` : ''}</small>
        </div>
        <div class="row-btns">
          <button class="btn btn-primary btn-sm" data-act="start" data-series="${esc(s.id)}" data-mode="exam">امتحان</button>
          <button class="btn btn-ghost btn-sm" data-act="start" data-series="${esc(s.id)}" data-mode="train">تدريب</button>
        </div>
      </article>`;
    }).join('');

    const cats = EXAM_TOPICS.map((c) => {
      const t = stats[c.id];
      const total = QBANK.filter((q) => q.topic === c.id).length;
      if (!total) return '';
      const m = t?.mastery;
      const lvl = t.level;
      return `
      <button class="cat-card" data-act="category" data-id="${esc(c.id)}">
        <b>${esc(c.title)}</b>
        ${fr(c.fr)}
        <span class="cat-meta"><span>${total} سؤال</span><span class="m-val lvl-${lvl}">${m == null ? 'جديد' : `${pct(m)}% · ${LEVEL_WORD[lvl]}`}</span></span>
        <span class="m-track"><i class="lvl-${lvl}" style="width:${m == null ? 0 : Math.max(3, pct(m))}%"></i></span>
      </button>`;
    }).join('');

    return `
      ${topbar('الامتحانات')}
      <section class="content">
        <div class="callout info"><b>بحال الامتحان الحقيقي:</b> ${CONFIG.examSize} سؤال فكل سلسلة، وخاصك ${need} جواب صحيح على الأقل باش تنجح.</div>
        <button class="banner pink" data-act="custom">
          <span class="tile-icon">${icon('target', 24)}</span>
          <span class="grow"><b>امتحان مخصص ليك</b><small>أسئلة مختارة على حساب نقاط الضعف ديالك</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">حسب نوع السؤال</h2>
        <div class="cat-grid">${cats}</div>
        <h2 class="section-title">السلاسل (${SERIES.length})</h2>
        <div class="list">${rows || '<div class="card">ما كاين حتى سلسلة.</div>'}</div>
        <h3 class="section-title">كيفاش خدام</h3>
        <ul class="card tips">
          <li>ختار الجواب (أو الأجوبة) بالضغط على الرقم.</li>
          <li><b>تصحيح</b> كيمسح الاختيار، و<b>موافق</b> كيأكد الجواب.</li>
          <li>يمكن يكونو جوج أجوبة صحاح فنفس السؤال.</li>
          <li>فالكلافيي: 1-4 للاختيار، Enter = موافق، Backspace = تصحيح.</li>
        </ul>
      </section>`;
  }

  function viewCategory() {
    const t = getTopic(state.id);
    const qs = QBANK.filter((q) => q.topic === state.id);
    const st = topicStats().find((x) => x.id === state.id);
    const items = P.get('items', {});
    const wrong = qs.filter((q) => items[q.uid]?.at(-1) === 0).length;
    return `
      ${topbar(esc(t.title))}
      <section class="content">
        <div class="card custom-hero">
          <h2>${esc(t.title)}</h2>
          ${fr(t.fr)}
          <div class="kpis three">
            <div class="kpi"><b>${qs.length}</b><span>سؤال فهاد النوع</span></div>
            <div class="kpi"><b>${st.seen}</b><span>جربتيهم</span></div>
            <div class="kpi"><b>${st.mastery == null ? '—' : pct(st.mastery) + '%'}</b><span class="lvl-${st.level}">${LEVEL_WORD[st.level]}</span></div>
          </div>
          <p class="muted">${qs.length > CONFIG.examSize ? `كل مرة كناخدو ${CONFIG.examSize} سؤال عشوائي من هاد النوع.` : 'السلسلة فيها جميع الأسئلة ديال هاد النوع.'}${wrong ? ` غلطتي ف${wrong} منهم آخر مرة.` : ''}</p>
        </div>
        <div class="modes">
          <button class="btn btn-primary mode-btn" data-act="start-category" data-id="${esc(t.id)}" data-mode="exam">امتحان<small>${CONFIG.secondsPerQuestion} ثانية لكل سؤال</small></button>
          <button class="btn btn-ghost mode-btn" data-act="start-category" data-id="${esc(t.id)}" data-mode="train">تدريب<small>التصحيح والشرح مباشرة</small></button>
        </div>
        ${t.lesson ? `<button class="btn btn-ghost btn-block" data-act="lesson" data-id="${esc(t.lesson)}">${icon('book', 18)} قرا الدرس ديال هاد النوع</button>` : ''}
      </section>`;
  }

  /* ---------------- Quiz ---------------- */
  function answerClass(q, n, chosen, reveal) {
    if (!reveal) return '';
    if (q.correct.includes(n)) return 'is-correct';
    if (chosen.includes(n)) return 'is-wrong';
    return '';
  }

  function answerList(q, chosen, reveal) {
    return q.answers.map((a) => {
      const cls = answerClass(q, a.n, chosen, reveal);
      const mark = reveal ? (q.correct.includes(a.n) ? '✓' : chosen.includes(a.n) ? '✗' : '') : '';
      return `<button class="answer ${cls}" data-act="toggle" data-n="${a.n}" aria-pressed="${chosen.includes(a.n)}" ${reveal ? 'disabled' : ''}>
          <span class="n">${a.n}</span><span>${esc(a.text)}</span><span class="mark">${mark}</span>
        </button>`;
    }).join('');
  }

  function qMedia(q, num, zoom = true) {
    if (q.svg) return `<div class="sign-hero"><span class="sign-svg">${q.svg}</span></div>`;
    if (!q.image) return '';
    return `
      <div class="q-media">
        <img src="${esc(q.image)}" alt="صورة السؤال ${num}" ${zoom ? 'data-act="zoom"' : ''}>
        <span class="q-num">${num}</span>
        ${zoom ? '<button class="zoom-hint" data-act="zoom">تكبير 🔍</button>' : ''}
      </div>`;
  }

  const topicTag = (q, revealed) => (q.signId && !revealed ? '' : `<span class="q-topic">${esc(getTopic(q.topic)?.title || '')}</span>`);

  const videoBtn = (q) => {
    return q.youtubeId ? `<a class="btn btn-ghost" href="${ytLink(q.youtubeId, q.answerTimeSec)}" target="_blank" rel="noopener">▶ الشرح فالفيديو (${esc(q.time)})</a>` : '';
  };

  function viewQuiz() {
    const q = currentQ();
    const total = state.questions.length;
    const reveal = state.revealed;
    const res = state.answers[q.uid];
    const keys = [1, 2, 3, 4].map((n) => {
      const exists = q.answers.some((a) => a.n === n);
      return `<button class="key" data-act="toggle" data-n="${n}" aria-pressed="${state.selection.includes(n)}" ${!exists || reveal ? 'disabled' : ''}>${n}</button>`;
    }).join('');

    const timer = state.mode === 'exam' ? `
      <div class="timer" id="timer" aria-label="الوقت المتبقي">
        <svg viewBox="0 0 50 50"><circle class="track" cx="25" cy="25" r="21"/><circle class="bar" cx="25" cy="25" r="21" stroke-dasharray="131.9" stroke-dashoffset="0"/></svg>
        <b>${state.timeLeft}</b>
      </div>` : '';

    const feedback = reveal ? `
      <div class="feedback ${res.ok ? 'ok' : 'bad'}">
        <h3>${res.ok ? '✓ جواب صحيح' : '✗ جواب غالط'} — الجواب الصحيح: ${q.correct.join(' و ')}</h3>
        <p>${esc(q.explanation)}</p>
        <div class="row">
          ${videoBtn(q)}
          <button class="btn btn-primary" data-act="next">${state.index < total - 1 ? 'السؤال التالي ←' : 'شوف النتيجة'}</button>
        </div>
      </div>` : '';

    return `
      <header class="topbar quiz-top">
        <div class="quiz-top-row">
          <button class="icon-btn" data-act="quit" aria-label="خروج">${icon('close')}</button>
          <div class="q-counter">السؤال ${state.index + 1} / ${total}<br><small>${state.mode === 'exam' ? 'امتحان' : 'تدريب'} · ${esc(state.title)}</small></div>
          ${timer}
        </div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      ${qMedia(q, state.index + 1)}
      <section class="content">
        ${topicTag(q, reveal)}
        <p class="q-text">${esc(q.question)}</p>
        <div class="answers">${answerList(q, reveal ? res.chosen : state.selection, reveal)}</div>
        ${feedback}
      </section>
      ${reveal ? '' : `
      <nav class="keypad">
        ${keys}
        <button class="btn btn-bad" data-act="clear">تصحيح</button>
        <button class="btn btn-ok" data-act="validate">موافق</button>
      </nav>`}`;
  }

  function updateSelectionUI() {
    app.querySelectorAll('[data-act="toggle"]').forEach((el) => {
      el.setAttribute('aria-pressed', String(state.selection.includes(Number(el.dataset.n))));
    });
  }

  function startTimer() {
    const C = 131.9;
    const paint = () => {
      const el = document.getElementById('timer');
      if (!el) return;
      el.querySelector('b').textContent = state.timeLeft;
      el.querySelector('.bar').style.strokeDashoffset = String(C * (1 - state.timeLeft / CONFIG.secondsPerQuestion));
      el.classList.toggle('low', state.timeLeft <= 5);
    };
    paint();
    timerId = setInterval(() => {
      state.timeLeft--;
      paint();
      if (state.timeLeft <= 0) validate(true);
    }, 1000);
  }

  function scoreRing(score, total, pass) {
    const C = 2 * Math.PI * 70;
    return `
      <div class="score-ring">
        <svg viewBox="0 0 160 160"><circle class="track" cx="80" cy="80" r="70"/>
          <circle class="bar" cx="80" cy="80" r="70" stroke="${pass ? 'var(--ok)' : 'var(--bad)'}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - score / total)}"/></svg>
        <div class="label"><div><b>${score}</b><span>من ${total}</span></div></div>
      </div>`;
  }

  function viewResults() {
    const { score, total } = state;
    const need = Math.round(total * CONFIG.passRatio);
    const pass = score >= need;
    const cells = state.questions.map((q, i) => {
      const ok = state.answers[q.uid]?.ok;
      return `<button class="cell ${ok ? 'ok' : 'bad'}" data-act="review" data-i="${i}" aria-label="السؤال ${i + 1}">${i + 1}</button>`;
    }).join('');
    const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
    const r = readiness();

    return `
      ${topbar('النتيجة', { act: 'home', iconName: 'home', label: 'الرئيسية' })}
      <section class="content">
        <div class="card">
          ${scoreRing(score, total, pass)}
          <p class="verdict ${pass ? 'ok' : 'bad'}">${pass ? 'مبروك! ناجح 🎉' : 'ما نجحتيش هاد المرة'}</p>
          <p class="muted" style="text-align:center;margin:4px 0 0">خاصك ${need} على الأقل باش تنجح · +${score * 10} نقطة</p>
        </div>
        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow"><span class="ready-top"><b>الجاهزية ديالك دابا</b>${statusPill(r)}</span><small>شوف التحليل الكامل فالملف ديالك</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h3 class="section-title">راجع الأجوبة (ضغط على رقم السؤال)</h3>
        <div class="grid-results">${cells}</div>
        <div class="actions">
          <button class="btn btn-primary" data-act="restart">عاود</button>
          <button class="btn btn-ghost" data-act="retry-wrong" ${wrong.length ? '' : 'disabled'}>عاود الغالطين (${wrong.length})</button>
        </div>
        <button class="btn btn-ghost btn-block" data-act="home">الرجوع للرئيسية</button>
      </section>`;
  }

  function viewReview() {
    const i = state.reviewIndex;
    const q = state.questions[i];
    const res = state.answers[q.uid] || { chosen: [], ok: false };
    const vb = videoBtn(q);
    return `
      ${topbar(`مراجعة السؤال ${i + 1}`)}
      ${qMedia(q, i + 1)}
      <section class="content">
        ${topicTag(q, true)}
        <p class="q-text">${esc(q.question)}</p>
        <div class="answers">${answerList(q, res.chosen, true)}</div>
        <div class="feedback ${res.ok ? 'ok' : 'bad'}">
          <h3>${res.ok ? '✓ جاوبتي صحيح' : res.timedOut && !res.chosen.length ? '⏱ سالا الوقت' : '✗ جاوبتي غالط'} — الصحيح: ${q.correct.join(' و ')}${res.chosen.length ? ` · نتا: ${res.chosen.join(' و ')}` : ''}</h3>
          <p>${esc(q.explanation)}</p>
          ${vb ? `<div class="row">${vb}</div>` : ''}
        </div>
        <div class="actions">
          <button class="btn btn-ghost" data-act="review-step" data-i="${i - 1}" ${i === 0 ? 'disabled' : ''}>→ السابق</button>
          <button class="btn btn-ghost" data-act="review-step" data-i="${i + 1}" ${i === state.questions.length - 1 ? 'disabled' : ''}>التالي ←</button>
        </div>
      </section>`;
  }

  /* ---------------- Lessons (Cours) ---------------- */
  function viewLessons() {
    const read = P.get('lessons.read', []);
    const items = LESSONS.map((l, i) => `
      <button class="list-item" data-act="lesson" data-id="${esc(l.id)}">
        <span class="num ${read.includes(l.id) ? 'done' : ''}">${read.includes(l.id) ? icon('check', 20) : i + 1}</span>
        <span class="grow"><b>${esc(l.title)}</b><small>${esc(l.summary)}</small></span>
        <span class="chev">${icon('fwd', 20)}</span>
      </button>`).join('');
    const n = read.filter((id) => getLesson(id)).length;
    return `
      ${topbar('الدروس')}
      <section class="content">
        <p class="lead muted">دروس قصيرة على أهم القواعد ديال كود الطريق. ${n ? `قريتي ${n} من ${LESSONS.length}.` : ''}</p>
        <div class="list">${items}</div>
      </section>`;
  }

  function signStrip(ids) {
    return `<div class="sign-strip">${ids.map(getSign).filter(Boolean).map((s) => `
      <button class="sign-chip" data-act="sign" data-id="${esc(s.id)}">
        <span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span>
      </button>`).join('')}</div>`;
  }

  function viewLesson() {
    const i = LESSONS.findIndex((l) => l.id === state.id);
    const l = LESSONS[i];
    const body = l.blocks.map((b) => {
      switch (b.t) {
        case 'h': return `<h3>${esc(b.text)}</h3>`;
        case 'p': return `<p>${esc(b.text)}</p>`;
        case 'list': return `<ul>${b.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
        case 'tip': return `<div class="callout tip"><b>نصيحة:</b> ${esc(b.text)}</div>`;
        case 'warn': return `<div class="callout warn"><b>انتباه:</b> ${esc(b.text)}</div>`;
        case 'signs': return signStrip(b.ids);
        default: return '';
      }
    }).join('');
    const prev = LESSONS[i - 1], nextL = LESSONS[i + 1];
    const topic = EXAM_TOPICS.find((t) => t.lesson === l.id);
    return `
      ${topbar(esc(l.title))}
      <section class="content lesson">
        <div class="lesson-head">
          <span class="num">${i + 1}</span>
          <div><h2>${esc(l.title)}</h2>${fr(l.fr)}</div>
        </div>
        <article class="card lesson-body">${body}</article>
        ${topic ? `<button class="btn btn-ghost btn-block" data-act="practice" data-id="${topic.id}">${icon('bolt', 18)} تدرب على «${esc(topic.title)}»</button>` : ''}
        <div class="actions">
          <button class="btn btn-ghost" data-act="lesson-step" data-id="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'}>→ السابق</button>
          ${nextL
            ? `<button class="btn btn-primary" data-act="lesson-step" data-id="${esc(nextL.id)}">الدرس التالي ←</button>`
            : '<button class="btn btn-primary" data-act="tests">دوز للامتحانات ←</button>'}
        </div>
      </section>`;
  }

  function markRead(id) {
    const read = P.get('lessons.read', []);
    if (!read.includes(id)) P.set('lessons.read', [...read, id]);
  }

  /* ---------------- Signs (Les plaques) ---------------- */
  function viewSigns() {
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const groups = SIGNS.groups.map((g) => {
      const list = SIGNS.signs.filter((s) => s.group === g.id);
      const t = stats['sign:' + g.id];
      return `
      <button class="list-item group-item" data-act="sign-group" data-id="${esc(g.id)}">
        <span class="sign-svg md">${list[0]?.svg || ''}</span>
        <span class="grow"><b>${esc(g.title)}</b><small>${fr(g.fr)} · ${list.length} علامة${t?.mastery != null ? ` · <span class="m-val lvl-${t.level}">${pct(t.mastery)}% ${LEVEL_WORD[t.level]}</span>` : ''}</small></span>
        <span class="chev">${icon('fwd', 20)}</span>
      </button>`;
    }).join('');
    return `
      ${topbar('علامات المرور')}
      <section class="content">
        <button class="banner" data-act="signs-quiz">
          <span class="banner-signs">${['stop', 'no-entry', 'curve-right'].map((id) => `<span class="sign-svg">${getSign(id)?.svg || ''}</span>`).join('')}</span>
          <span class="grow"><b>امتحن راسك فالعلامات</b><small>${CONFIG.signsQuizLength} علامات عشوائية، 4 اختيارات لكل وحدة</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">الأنواع</h2>
        <div class="list">${groups}</div>
      </section>`;
  }

  function viewSignGroup() {
    const g = getGroup(state.id);
    const list = SIGNS.signs.filter((s) => s.group === g.id);
    const items = P.get('items', {});
    return `
      ${topbar(esc(g.title))}
      <section class="content">
        <div class="callout info"><b>${fr(g.fr)}</b><br>${esc(g.rule)}</div>
        <div class="sign-grid">
          ${list.map((s) => {
            const h = items['s:' + s.id];
            const mark = h ? (h.at(-1) ? '<span class="sign-mark ok" aria-label="عرفتيها">✓</span>' : '<span class="sign-mark bad" aria-label="غلطتي فيها">✗</span>') : '';
            return `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}">
              ${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span>
            </button>`;
          }).join('')}
        </div>
        <button class="btn btn-primary btn-block" data-act="practice" data-id="sign:${esc(g.id)}">${icon('bolt', 18)} امتحن راسك فهاد النوع</button>
      </section>`;
  }

  function viewSign() {
    const s = getSign(state.id);
    const g = getGroup(s.group);
    const list = SIGNS.signs.filter((x) => x.group === s.group);
    const i = list.indexOf(s);
    return `
      ${topbar(esc(g.title))}
      <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
      <section class="content">
        <div class="card sign-info">
          <span class="sign-code"><bdi>${esc(s.code)}</bdi></span>
          <h2>${esc(s.name)}</h2>
          ${fr(s.fr)}
          <p>${esc(s.desc)}</p>
        </div>
        <div class="callout info"><b>${esc(g.title)}:</b> ${esc(g.rule)}</div>
        <div class="actions">
          <button class="btn btn-ghost" data-act="sign-step" data-id="${list[i - 1] ? esc(list[i - 1].id) : ''}" ${i > 0 ? '' : 'disabled'}>→ السابقة</button>
          <button class="btn btn-ghost" data-act="sign-step" data-id="${list[i + 1] ? esc(list[i + 1].id) : ''}" ${i < list.length - 1 ? '' : 'disabled'}>التالية ←</button>
        </div>
        <p class="muted center small">${i + 1} / ${list.length}</p>
      </section>`;
  }

  function viewSignsQuiz() {
    const item = state.items[state.index];
    const s = getSign(item.id);
    const total = state.items.length;
    const picked = state.picked;
    const options = item.options.map((id, k) => {
      const o = getSign(id);
      let cls = '', mark = '';
      if (picked) {
        if (id === item.id) { cls = 'is-correct'; mark = '✓'; }
        else if (id === picked) { cls = 'is-wrong'; mark = '✗'; }
      }
      return `<button class="answer ${cls}" data-act="pick-sign" data-id="${esc(id)}" ${picked ? 'disabled' : ''}>
          <span class="n">${k + 1}</span><span>${esc(o.name)}</span><span class="mark">${mark}</span>
        </button>`;
    }).join('');
    const ok = picked === item.id;
    return `
      <header class="topbar quiz-top">
        <div class="quiz-top-row">
          <button class="icon-btn" data-act="back" aria-label="خروج">${icon('close')}</button>
          <div class="q-counter">العلامة ${state.index + 1} / ${total}<br><small>امتحان العلامات</small></div>
        </div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
      <section class="content">
        <p class="q-text">شنو كتعني هاد العلامة؟</p>
        <div class="answers">${options}</div>
        ${picked ? `
        <div class="feedback ${ok ? 'ok' : 'bad'}">
          <h3>${ok ? '✓ جواب صحيح' : `✗ الجواب الصحيح: ${esc(s.name)}`}</h3>
          <p>${esc(s.desc)}</p>
          <div class="row"><button class="btn btn-primary" data-act="next-sign">${state.index < total - 1 ? 'العلامة التالية ←' : 'شوف النتيجة'}</button></div>
        </div>` : ''}
      </section>`;
  }

  function viewSignsResult() {
    const { score, total } = state;
    const pass = score >= Math.round(total * CONFIG.passRatio);
    const wrong = state.results.filter((r) => !r.ok).map((r) => getSign(r.id));
    return `
      ${topbar('نتيجة العلامات', { act: 'home', iconName: 'home', label: 'الرئيسية' })}
      <section class="content">
        <div class="card">
          ${scoreRing(score, total, pass)}
          <p class="verdict ${pass ? 'ok' : 'bad'}">${pass ? 'مزيان بزاف! 👏' : 'خاصك تراجع العلامات شوية'}</p>
          <p class="muted center small">+${score * 10} نقطة</p>
        </div>
        ${wrong.length ? `
          <h3 class="section-title">العلامات اللي غلطتي فيها</h3>
          <div class="sign-grid">${wrong.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>` : ''}
        <div class="actions">
          <button class="btn btn-primary" data-act="signs-retry">عاود</button>
          <button class="btn btn-ghost" data-act="profile">الملف ديالي</button>
        </div>
        <button class="btn btn-ghost btn-block" data-act="home">الرجوع للرئيسية</button>
      </section>`;
  }

  /* ---------------- Mistakes ---------------- */
  function viewMistakes() {
    const { questions, signs } = mistakeQuestions();
    const empty = !questions.length && !signs.length;
    return `
      ${topbar('أخطائي')}
      <section class="content">
        ${empty ? `
          <div class="card empty">
            <span class="tile-icon" style="--c:var(--ok)">${icon('check', 28)}</span>
            <b>ما كاين حتى غلط دابا</b>
            <p class="muted">دوز شي امتحان ولا امتحان العلامات، والأسئلة اللي غادي تغلط فيها غادي تبان هنا باش تراجعها. ملي تجاوب عليها صحيح، كتحيد من هنا.</p>
            <button class="btn btn-primary" data-act="tests">بدا امتحان</button>
          </div>` : `
          <button class="btn btn-primary btn-block" data-act="train-mistakes">${icon('redo', 18)} راجع جميع الأخطاء (${questions.length + signs.length})</button>`}
        ${questions.length ? `
          <h2 class="section-title">أسئلة الامتحانات (${questions.length})</h2>
          <div class="list">${questions.map((q) => `
            <div class="list-item mistake-row">
              ${q.image ? `<img class="series-thumb" src="${esc(q.image)}" alt="">` : `<span class="num">${icon('tests', 20)}</span>`}
              <span class="grow"><b>${esc(q.question)}</b><small>${esc(getTopic(q.topic)?.title || '')}</small></span>
            </div>`).join('')}
          </div>` : ''}
        ${signs.length ? `
          <h2 class="section-title">العلامات (${signs.length})</h2>
          <div class="sign-grid">${signs.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>` : ''}
      </section>`;
  }

  /* ---------------- Settings ---------------- */
  function viewSettings() {
    const theme = Store.get('theme', 'light');
    const shuffleOn = Store.get('shuffle', false);
    const me = activeProfile();
    return `
      ${topbar('الإعدادات')}
      <section class="content">
        <button class="list-item" data-act="profiles">
          ${avatarEl(me.avatar, 'md')}
          <span class="grow"><b>${esc(me.name)}</b><small>بدل ولا زيد ملف</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <div class="card setting">
          <div class="grow"><b>المظهر</b><small class="muted">الفاتح هو الافتراضي</small></div>
          <div class="seg" role="group" aria-label="المظهر">
            ${THEMES.map((t) => `<button data-act="set-theme" data-v="${t}" aria-pressed="${t === theme}">${THEME_LABEL[t]}</button>`).join('')}
          </div>
        </div>
        <div class="card setting">
          <div class="grow"><b>خلط ترتيب الأسئلة</b><small class="muted">فالامتحانات والتدريب</small></div>
          <button class="switch" role="switch" aria-checked="${shuffleOn}" data-act="shuffle" aria-label="خلط ترتيب الأسئلة"><i></i></button>
        </div>
        <div class="card setting">
          <div class="grow"><b>انيماسيون كاملة</b><small class="muted">الباجات كيدوزو بالسلايد. إلا طفيتيها كيبقى غير fade خفيف</small></div>
          <button class="switch" role="switch" aria-checked="${fullMotion()}" data-act="motion" aria-label="انيماسيون كاملة"><i></i></button>
        </div>
        <details class="card credits">
          <summary><b>مصدر صور العلامات</b><small class="muted">العلامات الرسمية ديال المغرب</small></summary>
          <p class="muted small">الصور من Wikimedia Commons (ملفات «MA road sign»، والعلامات اللي هي نفسها ففرنسا من ملفات «France road sign»)، تحت تراخيص CC BY-SA 3.0 / 4.0 وCC0 والملكية العامة.</p>
          <ul>${SIGNS.signs.map((x) => `<li><a href="${esc(x.credit.url)}" target="_blank" rel="noopener"><bdi>${esc(x.credit.file)}</bdi></a> — <bdi>${esc(x.credit.author || '—')}</bdi> · <bdi>${esc(x.credit.license)}</bdi></li>`).join('')}</ul>
        </details>
        <button class="btn btn-ghost btn-block text-bad" data-act="reset">مسح التقدم ديال «${esc(me.name)}»</button>
        <p class="muted small center">هاد التطبيق للتعلم. القواعد الرسمية هي اللي فمدونة السير (القانون 52.05).</p>
      </section>`;
  }

  /* ---------------- Lightbox ---------------- */
  function openLightbox(src) {
    const box = document.createElement('div');
    box.className = 'lightbox';
    box.innerHTML = `<img src="${esc(src)}" alt="">`;
    box.addEventListener('click', () => box.remove());
    document.body.appendChild(box);
  }
  function currentImage() {
    const q = state.screen === 'review' ? state.questions[state.reviewIndex] : currentQ();
    return q.image;
  }

  /* ---------------- Events ---------------- */
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const { act, id } = el.dataset;
    switch (act) {
      // navigation
      case 'back': back(); break;
      case 'home': goHome(); break;
      case 'tests': go({ screen: 'tests' }); break;
      case 'lessons': go({ screen: 'lessons' }); break;
      case 'signs': go({ screen: 'signs' }); break;
      case 'mistakes': go({ screen: 'mistakes' }); break;
      case 'settings': go({ screen: 'settings' }); break;
      case 'profile': go({ screen: 'profile' }); break;
      case 'profiles': go({ screen: 'profiles' }); break;
      // profiles
      case 'new-profile': go({ screen: 'profile-form', draft: { avatar: AVATARS[profiles().length % AVATARS.length].id } }); break;
      case 'edit-profile': { const p = activeProfile(); go({ screen: 'profile-form', draft: { id: p.id, name: p.name, avatar: p.avatar } }); break; }
      case 'pick-avatar': {
        state.draft.avatar = id;
        const a = getAvatar(id);
        app.querySelectorAll('.avatar-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === id)));
        const pv = document.getElementById('avPreview');
        pv.textContent = a.e; pv.style.setProperty('--c', a.c);
        break;
      }
      case 'save-profile': saveProfileFromForm(); break;
      case 'switch-profile': Store.set('active', id); goHome(); break;
      case 'delete-profile': {
        const p = activeProfile();
        if (confirm(`واش متأكد بغيتي تمسح الملف ديال «${p.name}» وجميع النتائج ديالو؟ ما يمكنش ترجعو.`)) { deleteProfile(p.id); resetTo({ screen: 'home' }); }
        break;
      }
      // series quiz
      case 'start': startSeries(el.dataset.series, el.dataset.mode); break;
      case 'toggle': toggle(Number(el.dataset.n)); break;
      case 'clear': clearSelection(); break;
      case 'validate': validate(false); break;
      case 'next': next(); break;
      case 'quit': if (confirm('بغيتي تخرج من الامتحان؟')) { state.leaving = true; back(); } break;
      case 'restart': restartQuiz(); break;
      case 'retry-wrong': {
        const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
        launchQuiz(wrong, 'train', { type: 'retry' }, 'عاود الغالطين', true);
        break;
      }
      case 'review': go({ ...state, screen: 'review', reviewIndex: Number(el.dataset.i) }); break;
      case 'review-step': { const i = Number(el.dataset.i); const dir = i > state.reviewIndex ? 'step' : 'step-back'; state.reviewIndex = i; render(dir); break; }
      case 'zoom': openLightbox(currentImage()); break;
      case 'train-mistakes': {
        const m = mistakeQuestions();
        launchQuiz(shuffle([...m.questions, ...m.signs.map(signQuestion)]), 'train', { type: 'mistakes' }, 'مراجعة الأخطاء');
        break;
      }
      // custom exam & practice
      case 'custom': go({ screen: 'custom', build: buildCustom() }); break;
      case 'start-custom': launchQuiz(state.build.questions, el.dataset.mode, { type: 'custom' }, 'امتحان مخصص'); break;
      case 'practice': practiceTopic(id); break;
      case 'category': go({ screen: 'category', id }); break;
      case 'start-category': startCategory(id, el.dataset.mode); break;
      // lessons
      case 'lesson': markRead(id); go({ screen: 'lesson', id }); break;
      case 'lesson-step': { const dir = LESSONS.findIndex((x) => x.id === id) > LESSONS.findIndex((x) => x.id === state.id) ? 'step' : 'step-back'; markRead(id); state.id = id; render(dir); break; }
      // signs
      case 'sign-group': go({ screen: 'sign-group', id }); break;
      case 'sign': go({ screen: 'sign', id }); break;
      case 'sign-step': { const dir = SIGNS.signs.findIndex((x) => x.id === id) > SIGNS.signs.findIndex((x) => x.id === state.id) ? 'step' : 'step-back'; state.id = id; render(dir); break; }
      case 'signs-quiz': startSignsQuiz(SIGNS.signs); break;
      case 'signs-retry': startSignsQuiz(state.poolIds.map(getSign).filter(Boolean), true); break;
      case 'pick-sign': pickSign(id); break;
      case 'next-sign': nextSign(); break;
      // settings
      case 'shuffle': Store.set('shuffle', !Store.get('shuffle', false)); render(); break;
      case 'motion': Store.set('motion', !fullMotion()); applyMotion(); render(); break;
      case 'set-theme': Store.set('theme', el.dataset.v); applyTheme(el.dataset.v); render(); break;
      case 'reset': {
        const p = activeProfile();
        if (confirm(`واش متأكد بغيتي تمسح النتائج، الأخطاء والدروس المقروءة ديال «${p.name}»؟`)) { Store.removePrefix(`p.${p.id}.`); render(); }
        break;
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    const box = document.querySelector('.lightbox');
    if (box) { if (e.key === 'Escape') box.remove(); return; }
    if (state.screen === 'profile-form') {
      if (e.key === 'Enter') { saveProfileFromForm(); e.preventDefault(); }
      return;
    }
    if (state.screen === 'quiz') {
      if (/^[1-4]$/.test(e.key)) { toggle(Number(e.key)); e.preventDefault(); }
      else if (e.key === 'Enter') { state.revealed ? next() : validate(false); e.preventDefault(); }
      else if (e.key === 'Backspace') { clearSelection(); e.preventDefault(); }
    } else if (state.screen === 'signs-quiz') {
      const opt = state.items[state.index].options[Number(e.key) - 1];
      if (/^[1-4]$/.test(e.key) && opt) { pickSign(opt); e.preventDefault(); }
      else if (e.key === 'Enter' && state.picked) { nextSign(); e.preventDefault(); }
    }
  });

  // Clear the "required" error as soon as the user types a name.
  app.addEventListener('input', (e) => {
    if (e.target.id === 'pName') {
      state.draft.name = e.target.value;
      e.target.classList.remove('invalid');
      const err = document.getElementById('pErr'); if (err) err.hidden = true;
    }
  });

  render();
})();
