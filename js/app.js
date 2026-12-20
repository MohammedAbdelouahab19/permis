/* Permis B — prototype (vanilla JS).
 * Structure kept close to what the Flutter app will need:
 *   DATA    -> data/series.json (window.PERMIS_DATA)       => Flutter: assets + model classes
 *   SIGNS   -> data/signs.js   (window.PERMIS_SIGNS)       => Flutter: svg assets + Sign model
 *   LESSONS -> data/lessons.js (window.PERMIS_LESSONS)     => Flutter: json assets + Lesson model
 *   INFR    -> data/infractions.js (window.PERMIS_INFRACTIONS) => Flutter: json asset + Infractions model
 *   SG      -> data/signs-guide.js (window.PERMIS_SIGN_GUIDE) => what to do + scene per sign
 *   LIGHTS  -> data/lights.js (window.PERMIS_LIGHTS)       => Flutter: json asset + Light / Situation models
 *   Store   -> localStorage wrapper (global keys)           => Flutter: shared_preferences
 *   P       -> per-profile storage ("permis.p.<id>.<key>")  => Flutter: one box per profile
 *   Stats   -> mastery / readiness computed from answers    => Flutter: a pure Dart service
 *   Nav     -> screen stack + browser history (back works)  => Flutter: Navigator
 *   Views   -> one render function per screen               => Flutter: one Widget per screen
 */
(() => {
  'use strict';

  const CONFIG = {
    secondsPerQuestion: 30, // exam mode timer
    passRatio: 0.8,         // 32/40 like the real exam (overridden by series.json passMark/examSize)
    examSize: 40,
    coverageTarget: 200,    // questions+signs to have tried before "knowledge" counts fully
    signsQuizLength: 10,
    customExamLength: 20,
    weakBelow: 0.7,         // a topic under 70% mastery is a weakness
    xpPerLevel: 200,
  };

  const DATA = window.PERMIS_DATA || { questions: [], series: [], categories: [], videos: [] };
  if (DATA.passMark && DATA.examSize) { CONFIG.passRatio = DATA.passMark / DATA.examSize; CONFIG.examSize = DATA.examSize; }
  const SIGNS = window.PERMIS_SIGNS || { groups: [], signs: [] };
  const LESSONS = window.PERMIS_LESSONS || [];
  const INFR = window.PERMIS_INFRACTIONS || null;
  const LIGHTS = window.PERMIS_LIGHTS || null;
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
  const LANG = window.PERMIS_I18N || { lang: 'dar', langs: {}, info: { locale: 'ar-MA' } };
  const fmtDate = (t) => new Date(t).toLocaleDateString(LANG.info.locale, { day: 'numeric', month: 'short' });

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
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    gavel: '<path d="m14.5 3.5 6 6M10.5 7.5l6 6M12.5 5.5l-4 4M8 14l-5 5 2 2 5-5"/><path d="M13 21h8"/>',
    coins: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
    minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    pause: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>',
    wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
    tow: '<path d="M2.5 16V8h10v8"/><path d="M12.5 10.5h4.5l3.5 3.5v2h-8"/><circle cx="6.5" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    jail: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    glass: '<path d="M7 3h10l-1 8a4 4 0 0 1-8 0z"/><path d="M12 15v6M8 21h8M7.5 7h9"/>',
    wrongway: '<path d="M7 20V4M7 4 4 7M7 4l3 3"/><path d="M17 4v16M17 20l-3-3M17 20l3-3"/>',
    plate: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M6 12h4M13 12h5"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="11" r="2"/><path d="M6 16c.5-1.3 1.4-2 2.5-2s2 .7 2.5 2M14 10h4M14 13h3"/>',
    doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
    crash: '<path d="M12 2.5 9.8 8.6 3.5 7.5l4 4.5-4 4.5 6.3-1.1L12 21.5l2.2-6.1 6.3 1.1-4-4.5 4-4.5-6.3 1.1z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    car: '<path d="M5 16v-5l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><path d="M5 11h14"/>',
  };
  const icon = (name, size = 22) => `<svg class="ico ico-${name}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const avatarEl = (avatarId, cls = '') => { const a = getAvatar(avatarId); return `<span class="avatar ${cls}" style="--c:${a.c}" aria-hidden="true">${a.e}</span>`; };

  const topbar = (title, { act = 'back', iconName = 'back', label = _t('رجوع'), extra = '' } = {}) => `
    <header class="topbar">
      <button class="icon-btn" data-act="${act}" aria-label="${label}">${icon(iconName)}</button>
      <h1>${title}</h1>${extra}
    </header>`;

  /* ---------------- Theme (light by default) ---------------- */
  const THEMES = ['light', 'dark', 'auto'];
  const THEME_LABEL = { light: _t('فاتح'), dark: _t('داكن'), auto: _t('تلقائي') };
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
  const videoLabel = (keys) => keys.map((k) => VIDEOS[k]?.number).filter(Boolean).map((n) => _t('س') + n).join('، ');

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
      question: _t('شنو كتعني هاد العلامة؟'),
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

  function topicStats() {
    const items = P.get('items', {});
    return ALL_TOPICS.map((t) => {
      const ms = t.uids.map((u) => itemMastery(items[u])).filter((m) => m != null);
      return { ...t, seen: ms.length, total: t.uids.length, mastery: ms.length ? avg(ms) : null };
    });
  }
  const weakTopics = (stats) => stats.filter((t) => t.mastery != null && t.mastery < CONFIG.weakBelow).sort((a, b) => a.mastery - b.mastery);

  function streak() {
    const days = new Set(P.get('days', []));
    let n = 0;
    const d = new Date();
    if (!days.has(d.toISOString().slice(0, 10))) d.setDate(d.getDate() - 1); // today not played yet: count from yesterday
    while (days.has(d.toISOString().slice(0, 10))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  const STATUS = {
    new: { label: _t('ما بديتيش'), text: _t('دوز أول امتحان باش نعرفو المستوى ديالك.') },
    far: { label: _t('مازال بعيد'), text: _t('خاصك تخدم بزاف: ابدا بالدروس والعلامات.') },
    progress: { label: _t('فالطريق'), text: _t('كتقدم مزيان، كمل على نقاط الضعف.') },
    close: { label: _t('قريب توجد'), text: _t('باقي ليك شوية! ركز على اللي تحت.') },
    ready: { label: _t('واجد للامتحان'), text: _t('المستوى ديالك كافي باش تنجح. بالتوفيق!') },
  };

  function readiness() {
    const items = P.get('items', {});
    const hist = P.get('history', []);
    const exams = hist.filter((h) => h.mode === 'exam' && h.total >= 10);
    const last5 = exams.slice(-5);
    const examAvg = last5.length ? avg(last5.map((h) => h.score / h.total)) : null;
    const passedLast3 = exams.slice(-3).filter((h) => h.score / h.total >= CONFIG.passRatio).length;
    const seen = ALL_UIDS.filter((u) => items[u]).length;
    const accuracy = seen ? avg(ALL_UIDS.filter((u) => items[u]).map((u) => itemMastery(items[u]))) : 0;
    const target = Math.min(ALL_UIDS.length, CONFIG.coverageTarget);
    const coverage = Math.min(1, seen / target);
    const knowledge = accuracy * (0.5 + 0.5 * coverage); // accurate AND has practised enough questions
    const read = P.get('lessons.read', []).filter((id) => getLesson(id)).length;
    const lessonsPct = LESSONS.length ? read / LESSONS.length : 1;
    const stats = topicStats();
    const weak = weakTopics(stats);
    const weakExam = weak.filter((t) => t.kind === 'exam');

    const score = examAvg == null
      ? Math.min(0.6, knowledge * 0.8 + lessonsPct * 0.2) // no exam yet: cap, an exam is needed to be "close"
      : examAvg * 0.5 + knowledge * 0.4 + lessonsPct * 0.1;
    const value = pct(score);

    let key;
    if (!seen && !exams.length) key = 'new';
    else if (exams.length >= 3 && passedLast3 >= 2 && examAvg >= CONFIG.passRatio && knowledge >= 0.7 && !weakExam.length) key = 'ready';
    else if (value >= 65) key = 'close';
    else if (value >= 35) key = 'progress';
    else key = 'far';

    const needs = [];
    if (exams.length < 3) needs.push({ text: `${_t('دوز {0} بالوقت (وضع "امتحان").', 3 - exams.length === 1 ? _t('امتحان واحد كامل') : `${_t('{0} امتحانات كاملين', 3 - exams.length)}`)}`, act: 'tests', btn: _t('امتحان') });
    if (examAvg != null && examAvg < CONFIG.passRatio) needs.push({ text: `${_t('طلع المعدل ديال آخر الامتحانات لـ{0}% (دابا {1}%).', pct(CONFIG.passRatio), pct(examAvg))}`, act: 'custom', btn: _t('امتحان مخصص') });
    else if (exams.length >= 3 && passedLast3 < 2) needs.push({ text: _t('نجح فـ2 من آخر 3 امتحانات على الأقل.'), act: 'tests', btn: _t('امتحان') });
    weak.slice(0, 3).forEach((t) => needs.push({ text: `${_t('حسن «{0}» ({1}% دابا، الهدف {2}%).', t.title, pct(t.mastery), pct(CONFIG.weakBelow))}`, act: 'practice', id: t.id, btn: _t('تدرب') }));
    if (seen < target) needs.push({ text: `${_t('جرب {0} سؤال/علامة آخرين على الأقل (جربتي {1} من {2}).', target - seen, seen, ALL_UIDS.length)}`, act: 'tests', btn: _t('سلسلة') });
    if (read < LESSONS.length) needs.push({ text: `${_t('قرا {0} دروس باقيين.', LESSONS.length - read)}`, act: 'lessons', btn: _t('الدروس') });

    return { key, value, ...STATUS[key], needs, exams, examAvg, knowledge, accuracy, seen, stats, weak, read };
  }

  const level = (xp) => ({ n: Math.floor(xp / CONFIG.xpPerLevel) + 1, progress: (xp % CONFIG.xpPerLevel) / CONFIG.xpPerLevel });

  /* ---------------- Navigation (screen stack synced with browser history) ---------------- */
  let state = activeProfile() ? { screen: 'home' } : { screen: 'profile-form', first: true, draft: { avatar: 'car' } };
  let stack = [];
  let goingHome = false;
  let timerId = null;
  history.replaceState({ d: 0 }, '');

  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

  function go(next, replace = false) {
    stopTimer();
    if (!replace) { stack.push(state); history.pushState({ d: stack.length }, ''); }
    state = next;
    render();
  }
  function back() { if (stack.length) history.back(); else goHome(); }
  function goHome() {
    stopTimer();
    if (!stack.length) { state = { screen: 'home' }; render(); return; }
    goingHome = true;
    history.go(-stack.length);
  }
  function resetTo(next) { stopTimer(); stack = []; history.replaceState({ d: 0 }, ''); state = next; render(); }
  window.addEventListener('popstate', () => {
    stopTimer();
    if (goingHome) { goingHome = false; stack = []; state = activeProfile() ? { screen: 'home' } : { screen: 'profile-form', first: true, draft: { avatar: 'car' } }; render(); return; }
    if (!stack.length) { render(); return; }
    if (state.screen === 'quiz' && !state.leaving && !confirm(_t('بغيتي تخرج من الامتحان؟'))) {
      history.pushState({ d: stack.length }, '');
      render();
      return;
    }
    state = stack.pop();
    render();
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
    launchQuiz(qs, mode, { type: 'category', id }, `${_t('سلسلة: {0}', t.title)}`, replace);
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

  function practiceTopic(id, replace = false) {
    const t = getTopic(id);
    if (!t) return;
    if (t.kind === 'sign') { startSignsQuiz(SIGNS.signs.filter((s) => 'sign:' + s.group === id), replace); return; }
    let qs = shuffle(QBANK.filter((q) => q.topic === id)).slice(0, 20);
    if (id === 'signs') qs = qs.concat(shuffle(SIGNS.signs).slice(0, 5).map(signQuestion));
    launchQuiz(qs, 'train', { type: 'topic', id }, `${_t('تدريب: {0}', t.title)}`, replace);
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
    if (state.mode === 'train') { state.revealed = true; render(); }
    else next();
  }

  function next() {
    stopTimer();
    if (state.index < state.questions.length - 1) {
      state.index++;
      state.selection = [];
      state.revealed = false;
      state.timeLeft = CONFIG.secondsPerQuestion;
      render();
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
    const items = shuffle(pool).slice(0, CONFIG.signsQuizLength).map((s) => ({ id: s.id, options: signOptions(s) }));
    go({ screen: 'signs-quiz', poolIds: pool.map((s) => s.id), full: pool.length === SIGNS.signs.length, items, index: 0, picked: null, results: [] }, replace);
  }

  function pickSign(id) {
    if (state.screen !== 'signs-quiz' || state.picked) return;
    const item = state.items[state.index];
    const ok = id === item.id;
    state.picked = id;
    state.results.push({ id: item.id, ok });
    record('s:' + item.id, ok);
    render();
  }

  function nextSign() {
    if (state.screen !== 'signs-quiz' || !state.picked) return;
    if (state.index < state.items.length - 1) { state.index++; state.picked = null; render(); return; }
    const score = state.results.filter((r) => r.ok).length;
    if (state.full) P.set('signs.best', Math.max(P.get('signs.best', 0) ?? 0, score));
    addHistory({ kind: 'signs', mode: 'quiz', title: _t('امتحان العلامات'), score, total: state.items.length });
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
    infractions: viewInfractions,
    'inf-sec': viewInfSection,
    drive: viewDrive,
    'drive-play': viewDrivePlay,
    lights: viewLights,
    light: viewLight,
    'lights-sim': viewLightsSim,
    'lights-table': viewLightsTable,
  };

  function render() {
    stopTimer();
    closeSignPop(true);
    unmountDrive();
    if (!activeProfile() && state.screen !== 'profile-form') state = { screen: 'profile-form', first: true, draft: { avatar: 'car' } };
    app.innerHTML = (VIEWS[state.screen] || viewHome)();
    if (state.screen === 'quiz' && state.mode === 'exam' && !state.revealed) startTimer();
    window.scrollTo(0, 0);
    if (state.screen === 'drive-play') mountDrive();
    if (state.screen === 'lights-sim') document.querySelector('.lg-chip.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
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
    const m = t.mastery;
    const lvl = m == null ? 'none' : m < 0.5 ? 'weak' : m < CONFIG.weakBelow ? 'mid' : m < 0.9 ? 'good' : 'top';
    const word = { none: _t('ما جربتيش'), weak: _t('ضعيف'), mid: _t('متوسط'), good: _t('مزيان'), top: _t('ممتاز') }[lvl];
    return `
      <button class="mastery" data-act="practice" data-id="${esc(t.id)}">
        <span class="m-head"><b>${esc(t.title)}</b><span class="m-val lvl-${lvl}">${m == null ? '—' : pct(m) + '%'} · ${word}</span></span>
        <span class="m-track"><i class="lvl-${lvl}" style="width:${m == null ? 0 : Math.max(3, pct(m))}%"></i><em style="inset-inline-start:${pct(CONFIG.weakBelow)}%"></em></span>
        <small>${_t('جربتي {0}/{1} · ضغط باش تتدرب', t.seen, t.total)}</small>
      </button>`;
  }

  /* ---------------- Home: pick a category ---------------- */
  function viewHome() {
    const me = activeProfile();
    const xp = P.get('xp', 0);
    const r = readiness();
    const nQuestions = QBANK.length;
    const mistakes = (() => { const m = mistakeQuestions(); return m.questions.length + m.signs.length; })();
    const signsBest = P.get('signs.best', null);
    const tip = r.needs[0]?.text || r.text;

    // Home cards: icon beside the title (flex row follows the page direction: icon on the right in Arabic, left in French)
    const tiles = [
      { act: 'tests', ic: 'tests', c: '#2448b8', title: _t('الامتحانات'), badges: [`${_t('{0} سلسلة', SERIES.length)}`, `${_t('{0} سؤال', nQuestions)}`], primary: true },
      { act: 'custom', ic: 'target', c: '#d6336c', title: _t('امتحان مخصص'), badges: [r.weak.length ? `${_t('{0} نقاط ضعف', r.weak.length)}` : _t('حسب مستواك')] },
      { act: 'lessons', ic: 'book', c: '#0b9a55', title: _t('الدروس'), badges: [`${_t('{0}/{1} مقروء', r.read, LESSONS.length)}`] },
      { act: 'signs', ic: 'sign', c: '#e8590c', title: _t('علامات المرور'), badges: [`${_t('{0} علامة', SIGNS.signs.length)}`] },
      ...(LIGHTS ? [{ act: 'lights', ic: 'bulb', c: '#f08c00', title: _t('الأضواء'), badges: [`${_t('{0} أنواع', LIGHTS.lights.length)}`] }] : []),
      ...(INFR ? [{ act: 'infractions', ic: 'gavel', c: '#dc2b2b', title: _t('المخالفات'), badges: [_t('8 أقسام')] }] : []),
      { act: 'drive', ic: 'wheel', c: '#0ca678', title: _t('السوقان'), badges: ['3D', `${_t('{0} مناورات', DRIVE_LEVELS.length)}`] },
      { act: 'signs-quiz', ic: 'bolt', c: '#7048e8', title: _t('امتحان العلامات'), badges: [signsBest != null ? `${_t('أحسن {0}/{1}', signsBest, CONFIG.signsQuizLength)}` : `${_t('{0} أسئلة', CONFIG.signsQuizLength)}`] },
      { act: 'mistakes', ic: 'redo', c: '#c2255c', title: _t('أخطائي'), badges: [mistakes ? `${_t('{0} للمراجعة', mistakes)}` : _t('صفر غلط')] },
      { act: 'profile', ic: 'user', c: '#1c7ed6', title: _t('الملف ديالي'), badges: [`${_t('المستوى {0}', level(xp).n)}`] },
    ].map((t) => `
      <button class="tile${t.primary ? ' primary' : ''}" style="--c:${t.c}" data-act="${t.act}">
        <span class="tile-icon">${icon(t.ic, t.primary ? 26 : 22)}</span>
        <span class="tile-text"><b>${t.title}</b><span class="tile-badges">${t.badges.map((x) => `<span class="badge">${x}</span>`).join('')}</span></span>
        ${t.primary ? `<span class="tile-go">${icon('fwd')}</span>` : ''}
      </button>`).join('');

    return `
      <header class="home-head">
        <div class="brand-row">
          <button class="me" data-act="profile" aria-label="${_t('الملف ديالي')}">
            ${avatarEl(me.avatar, 'md')}
            <span><b>${_t('مرحبا، {0} 👋', esc(me.name))}</b><small>${_t('⭐ {0} نقطة · المستوى {1}', xp, level(xp).n)}</small></span>
          </button>
          <span class="grow"></span>
          <button class="icon-btn" data-act="profiles" aria-label="${_t('بدل الملف')}" title="${_t('بدل الملف')}">${icon('users')}</button>
          <button class="icon-btn" data-act="settings" aria-label="${_t('الإعدادات')}" title="${_t('الإعدادات')}">${icon('sliders')}</button>
        </div>
      </header>
      <section class="content home-body">
        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow">
            <span class="ready-top">${_t('<b>الجاهزية للامتحان</b>{0}', statusPill(r))}</span>
            <small>${esc(tip)}</small>
          </span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">${_t('ختار القسم')}</h2>
        <nav class="tiles" aria-label="${_t('الأقسام')}">${tiles}</nav>
      </section>`;
  }

  /* ---------------- Profile: create / edit ---------------- */
  function viewProfileForm() {
    const d = state.draft;
    const a = getAvatar(d.avatar);
    return `
      ${state.first ? '' : topbar(d.id ? _t('تعديل الملف') : _t('ملف جديد'))}
      <section class="content profile-form ${state.first ? 'first' : ''}">
        ${state.first ? `
          <div class="welcome">
            <span class="logo">${getSign('yield')?.svg || ''}</span>
            <h1>${_t('مرحبا بيك فـ Permis B')}</h1>
            <p>${_t('صاوب الملف ديالك باش نتبعو النتائج ديالك، نعرفو نقاط الضعف، ونقولو ليك إمتى توجد للامتحان.')}</p>
            ${langSeg()}
          </div>` : ''}
        <div class="card form-card">
          <div class="avatar-preview" id="avPreview" style="--c:${a.c}">${a.e}</div>
          <label class="field">
            <span>${_t('سميتك')}</span>
            <input id="pName" type="text" maxlength="20" autocomplete="off" placeholder="${_t('مثلا: ياسين')}" value="${esc(d.name || '')}">
            <em class="field-error" id="pErr" hidden>${_t('كتب السمية ديالك')}</em>
          </label>
          <div class="field"><span>${_t('ختار أيقونة')}</span>
            <div class="avatar-grid" role="radiogroup" aria-label="${_t('الأيقونة')}">
              ${AVATARS.map((x) => `<button class="avatar-opt" role="radio" style="--c:${x.c}" data-act="pick-avatar" data-id="${x.id}" aria-checked="${x.id === d.avatar}">${x.e}</button>`).join('')}
            </div>
          </div>
          <button class="btn btn-primary btn-block" data-act="save-profile">${d.id ? _t('حفظ التعديلات') : _t('صاوب الملف وبدا')}</button>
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
        <span class="grow"><b>${esc(p.name)}</b><small>${_t('⭐ {0} نقطة · المستوى {1}', xp, level(xp).n)}</small></span>
        ${p.id === active ? `<span class="pill s-ready">${_t('{0} مفعل', icon('check', 14))}</span>` : `<span class="chev">${icon('fwd', 20)}</span>`}
      </button>`;
    }).join('');
    return `
      ${topbar(_t('الملفات'))}
      <section class="content">
        <p class="lead muted">${_t('كل ملف هو شخص بوحدو: النتائج، الأخطاء والتقدم ديالو منفصلين.')}</p>
        <div class="list">${list}</div>
        <button class="btn btn-ghost btn-block dashed" data-act="new-profile">${_t('{0} زيد ملف جديد', icon('plus', 18))}</button>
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
    const examStats = r.stats.filter((t) => t.kind === 'exam');
    const signStats = r.stats.filter((t) => t.kind === 'sign');
    const recent = r.exams.slice(-10);
    const a = getAvatar(me.avatar);

    const chart = recent.length ? `
      <div class="hist" role="list" aria-label="${_t('نتائج آخر الامتحانات')}">
        <span class="hist-line" style="bottom:${pct(CONFIG.passRatio)}%"><i>${_t('{0}% باش تنجح', pct(CONFIG.passRatio))}</i></span>
        ${recent.map((h, i) => {
          const v = pct(h.score / h.total);
          const ok = v >= pct(CONFIG.passRatio);
          const label = i === recent.length - 1 ? `<span class="hval">${v}%</span>` : ''; // label only the latest bar
          return `<button class="hbar ${ok ? 'ok' : 'bad'}" role="listitem" style="--h:${Math.max(4, v)}%" data-tip="${fmtDate(h.at)} · ${h.score}/${h.total} (${v}%)" aria-label="${_t('{0}: {1} من {2}', fmtDate(h.at), h.score, h.total)}">${label}<i></i></button>`;
        }).join('')}
      </div>
      <p class="muted small chart-note">${_t('آخر {0} امتحانات بالوقت · ضغط على عمود باش تشوف التفاصيل.', recent.length)}</p>` : `
      <div class="empty-mini">${_t('ما دوزتي حتى امتحان بالوقت.')} <button class="link" data-act="tests">${_t('دوز أول امتحان ←')}</button></div>`;

    return `
      ${topbar(_t('الملف ديالي'), { extra: `<button class="icon-btn" data-act="edit-profile" aria-label="${_t('تعديل الملف')}">${icon('edit')}</button>` })}
      <section class="content">
        <div class="card profile-hero" style="--c:${a.c}">
          ${avatarEl(me.avatar, 'lg')}
          <div class="grow">
            <h2>${esc(me.name)}</h2>
            <div class="xp-row"><span>${_t('⭐ {0} نقطة', xp)}</span><span>${_t('المستوى {0}', lv.n)}</span></div>
            <div class="xp-track" role="progressbar" aria-valuenow="${pct(lv.progress)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct(lv.progress)}%"></i></div>
            <small class="muted">${_t('{0} نقطة للمستوى {1}', CONFIG.xpPerLevel - (xp % CONFIG.xpPerLevel), lv.n + 1)}</small>
          </div>
        </div>

        <div class="card readiness s-${r.key}">
          <div class="readiness-top">
            ${ring(r.value, { size: 'lg' })}
            <div class="grow">
              <small class="muted">${_t('واش واجد للامتحان؟')}</small>
              <div>${statusPill(r)}</div>
              <p>${esc(r.text)}</p>
            </div>
          </div>
          ${r.needs.length ? `
          <h3>${r.key === 'ready' ? _t('باش تزيد تحسن') : _t('شنو خاصك باش تنجح')}</h3>
          <ul class="needs">
            ${r.needs.map((n) => `<li><span class="dot"></span><span class="grow">${esc(n.text)}</span>${n.act ? `<button class="btn btn-ghost btn-sm" data-act="${n.act}" ${n.id ? `data-id="${esc(n.id)}"` : ''}>${n.btn}</button>` : ''}</li>`).join('')}
          </ul>` : ''}
        </div>

        <div class="kpis">
          <div class="kpi"><b>${r.exams.length}</b><span>${_t('امتحانات بالوقت')}</span></div>
          <div class="kpi"><b>${passed}</b><span>${_t('نجحتي فيهم')}</span></div>
          <div class="kpi"><b>${r.examAvg == null ? '—' : pct(r.examAvg) + '%'}</b><span>${_t('معدل آخر 5')}</span></div>
          <div class="kpi"><b>${answered ? pct(correct / answered) + '%' : '—'}</b><span>${_t('دقة الأجوبة')}</span></div>
          <div class="kpi"><b>${r.seen}<small>/${ALL_UIDS.length}</small></b><span>${_t('أسئلة جربتيها')}</span></div>
          <div class="kpi"><b>${icon('fire', 16)} ${streak()}</b><span>${_t('أيام متتالية')}</span></div>
        </div>

        <h2 class="section-title">${_t('تطور النتائج')}</h2>
        <div class="card">${chart}</div>

        <h2 class="section-title">${_t('نقاط الضعف')}</h2>
        <div class="card weak-card">
          ${r.weak.length ? `
            <div class="chips">${r.weak.slice(0, 5).map((t) => `<button class="chip" data-act="practice" data-id="${esc(t.id)}">${esc(t.title)} <b>${pct(t.mastery)}%</b></button>`).join('')}</div>
            <p class="muted small">${_t('هادو المواضيع اللي فيهم أقل من {0}% ديال الأجوبة الصحيحة.', pct(CONFIG.weakBelow))}</p>`
          : `<p class="muted small">${r.seen ? _t('ما عندك حتى نقطة ضعف واضحة دابا. كمل هكا! 💪') : _t('جاوب على شي أسئلة باش نعرفو نقاط الضعف ديالك.')}</p>`}
          <button class="btn btn-primary btn-block" data-act="custom">${_t('{0} امتحان مخصص لنقاط الضعف', icon('target', 18))}</button>
        </div>

        <h2 class="section-title">${_t('مواضيع الامتحان')}</h2>
        <div class="card mastery-list">${examStats.map(masteryRow).join('')}</div>

        <h2 class="section-title">${_t('علامات المرور')}</h2>
        <div class="card mastery-list">${signStats.map(masteryRow).join('')}</div>

        <div class="actions">
          <button class="btn btn-ghost" data-act="profiles">${_t('{0} بدل الملف', icon('users', 18))}</button>
          <button class="btn btn-ghost text-bad" data-act="delete-profile">${_t('{0} مسح الملف', icon('trash', 18))}</button>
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
      ${topbar(_t('امتحان مخصص'))}
      <section class="content">
        <div class="card custom-hero">
          <span class="tile-icon" style="--c:#d6336c">${icon('target', 28)}</span>
          <h2>${_t('مركز على نقاط الضعف ديالك')}</h2>
          <p class="muted">${_t('{0} سؤال مختارين على حساب الأجوبة ديالك: اللي غلطتي فيهم اللول، من بعد المواضيع الضعيفة، والأسئلة اللي مازال ما شفتيهمش.', picks.length)}</p>
          <div class="kpis three">
            <div class="kpi"><b>${wrong}</b><span>${_t('غلطتي فيهم')}</span></div>
            <div class="kpi"><b>${fresh}</b><span>${_t('جداد عليك')}</span></div>
            <div class="kpi"><b>${signs}</b><span>${_t('علامات')}</span></div>
          </div>
          ${r.weak.length ? `<div class="chips">${r.weak.slice(0, 4).map((t) => `<span class="chip static">${esc(t.title)} <b>${pct(t.mastery)}%</b></span>`).join('')}</div>` : ''}
        </div>
        <div class="modes">
          <button class="btn btn-primary mode-btn" data-act="start-custom" data-mode="exam">${_t('امتحان')}<small>${_t('{0} ثانية لكل سؤال', CONFIG.secondsPerQuestion)}</small></button>
          <button class="btn btn-ghost mode-btn" data-act="start-custom" data-mode="train">${_t('تدريب')}<small>${_t('التصحيح والشرح مباشرة')}</small></button>
        </div>
        <p class="muted small center">${_t('الامتحان بالوقت كيتحسب فالجاهزية ديالك للامتحان.')}</p>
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
          <small>${_t('{0} سؤال{1}{2}{3}', n, s.videos?.length ? ` · ${esc(videoLabel(s.videos))}` : '', ex.best != null ? ` ${_t('· أحسن نتيجة')} <span class="lvl-text ${state === 'passed' ? 'good' : 'weak'}">${ex.best}/${n}</span>` : '', ex.attempts + tr.attempts ? ` ${_t('· {0} محاولات', ex.attempts + tr.attempts)}` : '')}</small>
        </div>
        <div class="row-btns">
          <button class="btn btn-primary btn-sm" data-act="start" data-series="${esc(s.id)}" data-mode="exam">${_t('امتحان')}</button>
          <button class="btn btn-ghost btn-sm" data-act="start" data-series="${esc(s.id)}" data-mode="train">${_t('تدريب')}</button>
        </div>
      </article>`;
    }).join('');

    const cats = EXAM_TOPICS.map((c) => {
      const t = stats[c.id];
      const total = QBANK.filter((q) => q.topic === c.id).length;
      if (!total) return '';
      const m = t?.mastery;
      const lvl = m == null ? 'none' : m < 0.5 ? 'weak' : m < CONFIG.weakBelow ? 'mid' : m < 0.9 ? 'good' : 'top';
      return `
      <button class="cat-card" data-act="category" data-id="${esc(c.id)}">
        <b>${esc(c.title)}</b>
        ${fr(c.fr)}
        <span class="cat-meta"><span>${_t('{0} سؤال', total)}</span><span class="m-val lvl-${lvl}">${m == null ? _t('جديد') : pct(m) + '%'}</span></span>
        <span class="m-track"><i class="lvl-${lvl}" style="width:${m == null ? 0 : Math.max(3, pct(m))}%"></i></span>
      </button>`;
    }).join('');

    return `
      ${topbar(_t('الامتحانات'))}
      <section class="content">
        <div class="callout info">${_t('<b>بحال الامتحان الحقيقي:</b> {0} سؤال فكل سلسلة، وخاصك {1} جواب صحيح على الأقل باش تنجح.', CONFIG.examSize, need)}</div>
        <button class="banner pink" data-act="custom">
          <span class="tile-icon">${icon('target', 24)}</span>
          <span class="grow"><b>${_t('امتحان مخصص ليك')}</b><small>${_t('أسئلة مختارة على حساب نقاط الضعف ديالك')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">${_t('حسب نوع السؤال')}</h2>
        <div class="cat-grid">${cats}</div>
        <h2 class="section-title">${_t('السلاسل ({0})', SERIES.length)}</h2>
        <div class="list">${rows || `<div class="card">${_t('ما كاين حتى سلسلة.')}</div>`}</div>
        <h3 class="section-title">${_t('كيفاش خدام')}</h3>
        <ul class="card tips">
          <li>${_t('ختار الجواب (أو الأجوبة) بالضغط على الرقم.')}</li>
          <li>${_t('<b>تصحيح</b> كيمسح الاختيار، و<b>موافق</b> كيأكد الجواب.')}</li>
          <li>${_t('يمكن يكونو جوج أجوبة صحاح فنفس السؤال.')}</li>
          <li>${_t('فالكلافيي: 1-4 للاختيار، Enter = موافق، Backspace = تصحيح.')}</li>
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
            <div class="kpi"><b>${qs.length}</b><span>${_t('سؤال فهاد النوع')}</span></div>
            <div class="kpi"><b>${st?.seen || 0}</b><span>${_t('جربتيهم')}</span></div>
            <div class="kpi"><b>${st?.mastery == null ? '—' : pct(st.mastery) + '%'}</b><span>${_t('المستوى')}</span></div>
          </div>
          <p class="muted">${qs.length > CONFIG.examSize ? `${_t('كل مرة كناخدو {0} سؤال عشوائي من هاد النوع.', CONFIG.examSize)}` : _t('السلسلة فيها جميع الأسئلة ديال هاد النوع.')}${wrong ? ` ${_t('غلطتي ف{0} منهم آخر مرة.', wrong)}` : ''}</p>
        </div>
        <div class="modes">
          <button class="btn btn-primary mode-btn" data-act="start-category" data-id="${esc(t.id)}" data-mode="exam">${_t('امتحان')}<small>${_t('{0} ثانية لكل سؤال', CONFIG.secondsPerQuestion)}</small></button>
          <button class="btn btn-ghost mode-btn" data-act="start-category" data-id="${esc(t.id)}" data-mode="train">${_t('تدريب')}<small>${_t('التصحيح والشرح مباشرة')}</small></button>
        </div>
        ${t.lesson ? `<button class="btn btn-ghost btn-block" data-act="lesson" data-id="${esc(t.lesson)}">${_t('{0} قرا الدرس ديال هاد النوع', icon('book', 18))}</button>` : ''}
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
    if (q.signIds?.length) { // our own sign questions: the official sign image(s) instead of a photo
      const svgs = q.signIds.map(getSign).filter(Boolean);
      return `<div class="sign-hero${svgs.length > 1 ? ' multi' : ''}">${svgs.map((g) => `<span class="sign-svg">${g.svg}</span>`).join('')}</div>`;
    }
    if (!q.image) return '';
    return `
      <div class="q-media">
        <img src="${esc(q.image)}" alt="${_t('صورة السؤال {0}', num)}" ${zoom ? 'data-act="zoom"' : ''}>
        <span class="q-num">${num}</span>
        ${zoom ? `<button class="zoom-hint" data-act="zoom">${_t('تكبير 🔍')}</button>` : ''}
      </div>
      ${q.placeholder && q.photo ? `<p class="photo-brief">${_t('<b>📷 صورة مؤقتة:</b> {0}', esc(q.photo))}</p>` : ''}`;
  }

  const videoBtn = (q) => {
    return q.youtubeId ? `<a class="btn btn-ghost" href="${ytLink(q.youtubeId, q.answerTimeSec)}" target="_blank" rel="noopener">${_t('▶ الشرح فالفيديو ({0})', esc(q.time))}</a>` : '';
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
      <div class="timer" id="timer" aria-label="${_t('الوقت المتبقي')}">
        <svg viewBox="0 0 50 50"><circle class="track" cx="25" cy="25" r="21"/><circle class="bar" cx="25" cy="25" r="21" stroke-dasharray="131.9" stroke-dashoffset="0"/></svg>
        <b>${state.timeLeft}</b>
      </div>` : '';

    const feedback = reveal ? `
      <div class="feedback ${res.ok ? 'ok' : 'bad'}">
        <h3>${_t('{0} — الجواب الصحيح: {1}', res.ok ? _t('✓ جواب صحيح') : _t('✗ جواب غالط'), q.correct.join(_t(' و ')))}</h3>
        <p>${esc(q.explanation)}</p>
        <div class="row">
          ${videoBtn(q)}
          <button class="btn btn-primary" data-act="next">${state.index < total - 1 ? _t('السؤال التالي ←') : _t('شوف النتيجة')}</button>
        </div>
      </div>` : '';

    return `
      <header class="topbar quiz-top">
        <div class="quiz-top-row">
          <button class="icon-btn" data-act="quit" aria-label="${_t('خروج')}">${icon('close')}</button>
          <div class="q-counter">${_t('السؤال {0} / {1}<br>', state.index + 1, total)}<small>${state.mode === 'exam' ? _t('امتحان') : _t('تدريب')} · ${esc(state.title)}</small></div>
          ${timer}
        </div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      ${qMedia(q, state.index + 1)}
      <section class="content">
        <p class="q-text">${esc(q.question)}</p>
        <div class="answers">${answerList(q, reveal ? res.chosen : state.selection, reveal)}</div>
        ${feedback}
      </section>
      ${reveal ? '' : `
      <nav class="keypad">
        ${keys}
        <button class="btn btn-bad" data-act="clear">${_t('تصحيح')}</button>
        <button class="btn btn-ok" data-act="validate">${_t('موافق')}</button>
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
        <div class="label"><div><b>${score}</b><span>${_t('من {0}', total)}</span></div></div>
      </div>`;
  }

  function viewResults() {
    const { score, total } = state;
    const need = Math.round(total * CONFIG.passRatio);
    const pass = score >= need;
    const cells = state.questions.map((q, i) => {
      const ok = state.answers[q.uid]?.ok;
      return `<button class="cell ${ok ? 'ok' : 'bad'}" data-act="review" data-i="${i}" aria-label="${_t('السؤال {0}', i + 1)}">${i + 1}</button>`;
    }).join('');
    const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
    const r = readiness();

    return `
      ${topbar(_t('النتيجة'), { act: 'home', iconName: 'home', label: _t('الرئيسية') })}
      <section class="content">
        <div class="card">
          ${scoreRing(score, total, pass)}
          <p class="verdict ${pass ? 'ok' : 'bad'}">${pass ? _t('مبروك! ناجح 🎉') : _t('ما نجحتيش هاد المرة')}</p>
          <p class="muted" style="text-align:center;margin:4px 0 0">${_t('خاصك {0} على الأقل باش تنجح · +{1} نقطة', need, score * 10)}</p>
        </div>
        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow"><span class="ready-top">${_t('<b>الجاهزية ديالك دابا</b>{0}', statusPill(r))}</span><small>${_t('شوف التحليل الكامل فالملف ديالك')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h3 class="section-title">${_t('راجع الأجوبة (ضغط على رقم السؤال)')}</h3>
        <div class="grid-results">${cells}</div>
        <div class="actions">
          <button class="btn btn-primary" data-act="restart">${_t('عاود')}</button>
          <button class="btn btn-ghost" data-act="retry-wrong" ${wrong.length ? '' : 'disabled'}>${_t('عاود الغالطين ({0})', wrong.length)}</button>
        </div>
        <button class="btn btn-ghost btn-block" data-act="home">${_t('الرجوع للرئيسية')}</button>
      </section>`;
  }

  function viewReview() {
    const i = state.reviewIndex;
    const q = state.questions[i];
    const res = state.answers[q.uid] || { chosen: [], ok: false };
    const vb = videoBtn(q);
    return `
      ${topbar(`${_t('مراجعة السؤال {0}', i + 1)}`)}
      ${qMedia(q, i + 1)}
      <section class="content">
        <p class="q-text">${esc(q.question)}</p>
        <div class="answers">${answerList(q, res.chosen, true)}</div>
        <div class="feedback ${res.ok ? 'ok' : 'bad'}">
          <h3>${_t('{0} — الصحيح: {1}{2}', res.ok ? _t('✓ جاوبتي صحيح') : res.timedOut && !res.chosen.length ? _t('⏱ سالا الوقت') : _t('✗ جاوبتي غالط'), q.correct.join(_t(' و ')), res.chosen.length ? ` ${_t('· نتا: {0}', res.chosen.join(_t(' و ')))}` : '')}</h3>
          <p>${esc(q.explanation)}</p>
          ${vb ? `<div class="row">${vb}</div>` : ''}
        </div>
        <div class="actions">
          <button class="btn btn-ghost" data-act="review-step" data-i="${i - 1}" ${i === 0 ? 'disabled' : ''}>${_t('→ السابق')}</button>
          <button class="btn btn-ghost" data-act="review-step" data-i="${i + 1}" ${i === state.questions.length - 1 ? 'disabled' : ''}>${_t('التالي ←')}</button>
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
      ${topbar(_t('الدروس'))}
      <section class="content">
        <p class="lead muted">${_t('دروس قصيرة على أهم القواعد ديال كود الطريق. {0}', n ? `${_t('قريتي {0} من {1}.', n, LESSONS.length)}` : '')}</p>
        ${INFR ? `<button class="banner inf-banner" data-act="infractions">
          <span class="tile-icon">${icon('gavel', 24)}</span>
          <span class="grow"><b>${_t('المخالفات والعقوبات بالرسومات')}</b><small>${_t('الغرامات، النقط، الجنح والمحجز فصفحة وحدة')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>` : ''}
        ${LIGHTS ? `<button class="banner inf-banner lg-banner" data-act="lights">
          <span class="tile-icon">${icon('bulb', 24)}</span>
          <span class="grow"><b>${_t('الأضواء: الرموز والحالات')}</b><small>${_t('أشمن ضو تشعل فالليل، الضباب، الشتا، النفق…')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>` : ''}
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
        case 'tip': return `<div class="callout tip">${_t('<b>نصيحة:</b> {0}', esc(b.text))}</div>`;
        case 'warn': return `<div class="callout warn">${_t('<b>انتباه:</b> {0}', esc(b.text))}</div>`;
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
        ${topic ? `<button class="btn btn-ghost btn-block" data-act="practice" data-id="${topic.id}">${_t('{0} تدرب على «{1}»', icon('bolt', 18), esc(topic.title))}</button>` : ''}
        <div class="actions">
          <button class="btn btn-ghost" data-act="lesson-step" data-id="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'}>${_t('→ السابق')}</button>
          ${nextL
            ? `<button class="btn btn-primary" data-act="lesson-step" data-id="${esc(nextL.id)}">${_t('الدرس التالي ←')}</button>`
            : `<button class="btn btn-primary" data-act="tests">${_t('دوز للامتحانات ←')}</button>`}
        </div>
      </section>`;
  }

  function markRead(id) {
    const read = P.get('lessons.read', []);
    if (!read.includes(id)) P.set('lessons.read', [...read, id]);
  }

  /* ---------------- Infractions & sanctions (infographic) ---------------- */
  const CONS = {
    fine: { ic: 'coins', label: _t('غرامة') },
    points: { ic: 'minus', label: _t('خصم النقط') },
    suspend: { ic: 'pause', label: _t('توقيف الرخصة') },
    stop: { ic: 'wheel', label: _t('توقيف المركبة') },
    pound: { ic: 'tow', label: _t('المحجز') },
    seize: { ic: 'lock', label: _t('المصادرة') },
    jail: { ic: 'jail', label: _t('الحبس') },
    ban: { ic: 'ban', label: _t('منع / حرمان') },
  };
  const dh = (n) => n.toLocaleString('de-DE');
  // keep signed numbers (−4, +4) readable inside right-to-left text
  const num = (t) => esc(t).replace(/([−+]\s?[\d.,]+)/g, '<bdi dir="ltr">$1</bdi>');
  const consChip = (c) => `<span class="cons k-${c.k}">${icon(CONS[c.k].ic, 15)}<span>${num(c.t)}</span></span>`;
  // 30 little blocks = the points balance. `lost` blocks at the end are shown as lost.
  const pips = (have, lost = 0, total = 30) => `<span class="pips" role="img" aria-label="${have - lost}/${total}">${
    Array.from({ length: total }, (_, i) => `<i class="${i < have - lost ? 'on' : i < have ? 'lost' : ''}"></i>`).join('')}</span>`;

  // Infractions content, split in sections: the hub lists them, each one opens on its own screen.
  function infSections() {
    const I = INFR;
    const SCALE = 1400;
    const P_ = I.points;

    const compareCol = (c, cls) => `
      <div class="vs-col ${cls}">
        <span class="vs-tag">${esc(c.title)}</span>${fr(c.fr)}
        <ul>${c.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>`;

    const classes = I.classes.map((c) => `
      <article class="cls" style="--c:${c.color}">
        <div class="cls-top">
          <span class="cls-n">${c.n}</span>
          <div class="grow"><b>${esc(c.title)}</b>${fr(c.fr)}</div>
          <span class="cls-pts">${icon('minus', 14)} ${esc(c.points)}</span>
        </div>
        <div class="range" aria-label="${_t('{0} – {1} درهم', c.min, c.max)}">
          <span class="range-track"><i style="inset-inline-start:${(c.min / SCALE) * 100}%;width:${((c.max - c.min) / SCALE) * 100}%"></i></span>
          <span class="range-val">${_t('<b>{0} – {1}</b> درهم', dh(c.min), dh(c.max))}</span>
        </div>
        <div class="ex">${c.examples.map((e) => `
          <span class="ex-chip">${esc(e.t)}${e.p ? `<em><bdi dir="ltr">−${e.p}</bdi></em>` : ''}${e.note ? `<small>${esc(e.note)}</small>` : ''}</span>`).join('')}</div>
      </article>`).join('');

    const speed = `
      <div class="speedbar">${I.speed.map((b) => `
        <div class="sp" style="--c:${b.color}">
          <span class="sp-label">${esc(b.label)}</span>
          <span class="sp-bar"></span>
          <b>${esc(b.verdict)}</b>
          <small>${num(b.points)}</small>
        </div>`).join('')}
      </div>
      <div class="sp-example">
        <span class="sp-sign">60</span>
        <span>${_t('{0} <b>107</b> كلم/س', icon('car', 18))}</span>
        <span class="sp-arrow">←</span>
        <span>${_t('فتّي بـ <b>47</b>')}</span>
        <span class="sp-arrow">←</span>
        <span class="cons k-points">${_t('درجة 1 · <bdi dir="ltr">−4</bdi> نقط')}</span>
      </div>`;

    const legend = Object.entries(CONS).map(([k, v]) => `<span class="cons k-${k}">${icon(v.ic, 14)}<span>${v.label}</span></span>`).join('');
    const delits = I.delits.map((d) => `
      <article class="delit">
        <div class="delit-top">
          <span class="delit-ic">${icon(d.icon, 22)}</span>
          <div class="grow"><b>${esc(d.title)}</b>${d.sub ? `<small>${esc(d.sub)}</small>` : ''}</div>
        </div>
        <div class="cons-row">${d.cons.map(consChip).join('')}</div>
        ${d.note ? `<p class="delit-note">${icon('check', 14)} ${esc(d.note)}</p>` : ''}
      </article>`).join('');

    const recover = P_.recover.map((r, i) => `
      <li class="${i === P_.recover.length - 1 ? 'alt' : ''}">
        <span class="tl-dot">${icon(i === P_.recover.length - 1 ? 'book' : 'clock', 15)}</span>
        <div><b>${esc(r.when)}</b>${r.note ? `<small>${esc(r.note)}</small>` : ''}</div>
        <span class="tl-gain">${num(r.gain)}</span>
      </li>`).join('');

    const vehicle = I.vehicle.map((v, i) => `
      <article class="veh k-${v.k}">
        <div class="veh-top"><span class="veh-ic">${icon(CONS[v.k].ic, 22)}</span>
          <div class="grow"><b>${esc(v.title)}</b>${fr(v.fr)}</div>
          <span class="veh-lvl" aria-label="${_t('الخطورة {0}/3', i + 1)}">${[0, 1, 2].map((j) => `<i class="${j <= i ? 'on' : ''}"></i>`).join('')}</span>
        </div>
        <p>${esc(v.desc)}</p>
        <ul>${v.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </article>`).join('');

    const docs = I.docs.map((d) => `
      <div class="doc ${d.need ? 'yes' : 'no'}">
        <span class="doc-ic">${icon(d.need ? 'check' : 'close', 18)}</span>
        <b>${esc(d.t)}</b>${d.note ? `<small>${esc(d.note)}</small>` : ''}
      </div>`).join('');

    return [
      { id: 'inf-what', ic: 'gavel', c: '#7b2cbf', title: _t('مخالفة ولا جنحة؟'), sub: _t('جوج أنواع ديال الأخطاء، وماشي نفس العقوبة'), body: `
          <div class="vs">
            ${compareCol(I.compare.contravention, 'c')}
            <span class="vs-mid">VS</span>
            ${compareCol(I.compare.delit, 'd')}
          </div>
        ` },
      { id: 'inf-classes', ic: 'coins', c: '#dc2b2b', title: _t('الدرجات ديال المخالفات'), sub: _t('كلما كان الرقم صغير، كلما كانت المخالفة خطيرة'), body: `
          <div class="scale-axis"><span>0</span><span>700</span><span>${_t('1.400 درهم')}</span></div>
          ${classes}
          <p class="inf-tip">${icon('clock', 16)}<span>${_t('الغرامة كتخلصها فالحين ولا خلال <b>30 يوم</b>. من بعد كتمشي للمحكمة.')}</span></p>
        ` },
      { id: 'inf-speed', ic: 'car', c: '#e8590c', title: _t('السرعة: شحال فتّي؟'), sub: _t('العقوبة كتبدل على حساب الفرق مع السرعة المسموح بها (كلم/س)'), body: `
          ${speed}
        ` },
      { id: 'inf-delits', ic: 'jail', c: '#495057', title: _t('الجنح الكبار'), sub: _t('هادو ماشي غير غرامة: المحكمة، الرخصة والطوموبيل'), body: `
          <div class="legend">${legend}</div>
          <div class="delits">${delits}</div>
        ` },
      { id: 'inf-points', ic: 'minus', c: '#2448b8', title: _t('رصيد النقط'), sub: _t('كل مربع = نقطة'), body: `
          <div class="pts-row">
            <div class="pts-label"><b>${_t('سائق جديد')}</b><small>${_t('فترة اختبارية عامين · 90 كلم/س')}</small></div>
            ${pips(P_.newDriver)}<span class="pts-n">${P_.newDriver}</span>
          </div>
          <div class="pts-arrow">${_t('{0} من بعد عامين بلا مشاكل', icon('clock', 15))}</div>
          <div class="pts-row">
            <div class="pts-label"><b>${_t('سائق عادي')}</b><small>${_t('الرصيد الكامل')}</small></div>
            ${pips(P_.normal)}<span class="pts-n">${P_.normal}</span>
          </div>

          <h3 class="inf-sub">${_t('{0} أكثر ما يمكن يتنقص ليك فمرة وحدة', icon('minus', 16))}</h3>
          ${P_.maxLoss.map((m) => `
            <div class="pts-row loss">
              <div class="pts-label"><b><bdi dir="ltr">−${m.v}</bdi></b><small>${esc(m.t)}</small></div>
              ${pips(30, m.v)}
            </div>`).join('')}

          <h3 class="inf-sub">${_t('{0} كيفاش ترجع النقط', icon('redo', 16))}</h3>
          <ol class="timeline">${recover}</ol>

          <h3 class="inf-sub zero">${_t('{0} إلا وصلتي لـ 0 نقطة', icon('ban', 16))}</h3>
          <ol class="flow">${P_.zero.map((z, i) => `<li><span>${i + 1}</span>${esc(z)}</li>`).join('')}</ol>

          <div class="callout warn"><b>${_t('الدورة فالسلامة الطرقية إجبارية:')}</b>
            <ul>${P_.courseRequired.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        ` },
      { id: 'inf-pay', ic: 'card', c: '#0b9a55', title: _t('خلاص الغرامة'), sub: _t('شنو كيوقع من بعد ما يوقفك العون'), body: `
          <div class="fc">
            <div class="fc-node start">${_t('{0} العون سجل المخالفة', icon('shield', 18))}</div>
            <div class="fc-split">
              <div class="fc-branch">
                <span class="fc-edge">${_t('خلصتي فالحين')}</span>
                <div class="fc-node ok">${_t('{0} صافي، سالات', icon('check', 18))}</div>
              </div>
              <div class="fc-branch">
                <span class="fc-edge">${_t('ما خلصتيش')}</span>
                <div class="fc-node warn">${_t('{0} العون يقدر يحتفظ بالرخصة', icon('card', 18))}</div>
                <span class="fc-down">↓</span>
                <div class="fc-node">${icon('clock', 18)}<span>${_t('عندك <b>30 يوم</b> باش تخلص')}</span></div>
                <div class="fc-split mini">
                  <div class="fc-branch"><span class="fc-edge">${_t('خلصتي')}</span><div class="fc-node ok">${_t('ترجع ليك الرخصة')}</div></div>
                  <div class="fc-branch"><span class="fc-edge">${_t('ما خلصتيش')}</span><div class="fc-node bad">${_t('{0} المحكمة', icon('gavel', 16))}</div></div>
                </div>
              </div>
            </div>
          </div>
          <div class="pay-how">
            ${I.pay.how.map((h) => `<span class="pay ok">${icon('check', 15)} ${esc(h)}</span>`).join('')}
            <span class="pay no">${icon('close', 15)} ${esc(I.pay.notHow)}</span>
          </div>
          <p class="inf-tip">${icon('redo', 16)}<span>${_t('عاودتي نفس المخالفة (بحال الهاتف) قبل ما يدوز عام؟ الغرامة <b>كتضاعف ×2</b>.')}</span></p>
        ` },
      { id: 'inf-car', ic: 'tow', c: '#1c7ed6', title: _t('الطوموبيل: شنو يوقع ليها؟'), sub: _t('من الأخف للأخطر'), body: `
          <div class="vehs">${vehicle}</div>
        ` },
      { id: 'inf-docs', ic: 'doc', c: '#d99a00', title: _t('الأوراق عند المراقبة'), sub: _t('خاصهم يكونو ديما فالطوموبيل'), body: `
          <div class="docs">${docs}</div>
        ` },
    ];
  }

  const infPractice = () => {
    const nQ = QBANK.filter((q) => q.topic === 'infractions').length;
    return `<button class="btn btn-primary btn-block" data-act="practice" data-id="infractions">${_t('{0} تدرب على {1} سؤال فالمخالفات', icon('bolt', 18), nQ)}</button>`;
  };

  function viewInfractions() {
    const secs = infSections();
    return `
      ${topbar(_t('المخالفات والعقوبات'))}
      <section class="content inf">
        <div class="inf-hero">
          <span class="inf-hero-ic">${icon('gavel', 30)}</span>
          <h2>${_t('شنو كيوقع إلا خالفتي؟')}</h2>
          <p>${_t('كلشي فصفحة وحدة: الغرامات، النقط، الجنح والمحجز. شوف الرسومات وفهم دغيا.')}</p>
          <div class="inf-kpis">
            <span>${_t('<b>3</b>درجات ديال المخالفات')}</span>
            <span>${_t('<b>30</b>نقطة فالرخصة')}</span>
            <span>${_t('<b>30</b>يوم باش تخلص')}</span>
          </div>
        </div>
        <h2 class="section-title">${_t('ختار الموضوع')}</h2>
        <nav class="inf-grid" aria-label="${_t('الأقسام')}">${secs.map((x, i) => `
          <button class="inf-card" style="--c:${x.c}" data-act="inf-sec" data-id="${x.id}">
            <span class="inf-card-top"><span class="inf-card-ic">${icon(x.ic, 22)}</span><span class="inf-card-n">${i + 1}</span></span>
            <b>${x.title}</b><small>${x.sub}</small>
          </button>`).join('')}
        </nav>
        ${infPractice()}
        <p class="inf-foot muted">${_t('المعلومات مأخوذة من الأسئلة ديال السلاسل (القانون 52.05). تأكد ديما من الجديد عند مدرسة السياقة ديالك.')}</p>
      </section>`;
  }

  function viewInfSection() {
    const secs = infSections();
    const i = Math.max(0, secs.findIndex((x) => x.id === state.id));
    const x = secs[i], prev = secs[i - 1], next = secs[i + 1];
    return `
      ${topbar(x.title)}
      <section class="content inf">
        <div class="step-head" style="--c:${x.c}">
          <span class="inf-card-ic">${icon(x.ic, 22)}</span>
          <div class="grow"><small>${_t('القسم {0} من {1}', i + 1, secs.length)}</small><b>${x.sub}</b></div>
        </div>
        <div class="step-dots" aria-hidden="true">${secs.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('')}</div>
        <section class="card inf-sec">${x.body}</section>
        ${next ? '' : infPractice()}
        <div class="actions">
          <button class="btn btn-ghost" data-act="inf-step" data-id="${prev ? prev.id : ''}" ${prev ? '' : 'disabled'}>${_t('→ السابق')}</button>
          ${next ? `<button class="btn btn-primary" data-act="inf-step" data-id="${next.id}">${next.title} ←</button>`
                 : `<button class="btn btn-primary" data-act="infractions-home">${_t('رجع للمواضيع')}</button>`}
        </div>
      </section>`;
  }
  /* ---------------- Lights course (الأضواء) ---------------- */
  // Dashboard symbols (simplified ISO 2575 pictograms), drawn in the light's dashboard colour.
  function lightSymbol(id, size = 40) {
    const L = getLight(id);
    const c = L ? L.color : '#2fb344';
    const lampL = '<path d="M24 12 C40 12 40 36 24 36 Z"/>';           // lamp, rays to the left
    const lampR = '<path d="M24 12 C8 12 8 36 24 36 Z"/>';             // lamp, rays to the right
    const rays = (y0, dy, x1 = 20, x2 = 6, n = 4, step = 6) => Array.from({ length: n }, (_, i) => `<line x1="${x1}" y1="${y0 + i * step}" x2="${x2}" y2="${y0 + i * step + dy}"/>`).join('');
    const wave = (x) => `<path d="M${x} 9 q-3 5 0 10 q3 5 0 10 q-3 5 0 10"/>`;
    const body = {
      pos: '<path d="M20 15 A9 9 0 0 0 20 33 Z"/><path d="M28 15 A9 9 0 0 1 28 33 Z"/>'
        + '<line x1="9" y1="17" x2="3" y2="14"/><line x1="8" y1="24" x2="2" y2="24"/><line x1="9" y1="31" x2="3" y2="34"/>'
        + '<line x1="39" y1="17" x2="45" y2="14"/><line x1="40" y1="24" x2="46" y2="24"/><line x1="39" y1="31" x2="45" y2="34"/>',
      low: lampL + rays(15, 6),
      high: `<g fill="${c}">${lampL}</g>` + rays(15, 0),
      ffog: lampL + rays(16, 6, 20, 6, 3, 8) + wave(13),
      rfog: lampR + rays(16, 0, 28, 44, 3, 8) + wave(36),
      hazard: '<path d="M24 6 L43 40 H5 Z"/><path d="M24 17 L34 35 H14 Z"/>',
      blink: `<g fill="${c}" stroke="none"><path d="M3 24 l10 -9 v5.5 h7 v7 h-7 v5.5 z"/><path d="M45 24 l-10 -9 v5.5 h-7 v7 h7 v5.5 z"/></g>`,
      drl: lampL + '<line x1="20" y1="16" x2="9" y2="10"/><line x1="19" y1="24" x2="7" y2="24"/><line x1="20" y1="32" x2="9" y2="38"/>',
    }[id] || '';
    return `<svg class="lsym" viewBox="0 0 48 48" width="${size}" height="${size}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // Top-down scene of a situation, with the lights that are on (use[] === 'yes', or the light being explained).
  function lightScene(sit, focus) {
    const sc = sit.scene || {};
    const on = new Set(Object.entries(sit.use).filter(([, v]) => v === 'yes').map(([k]) => k));
    if (focus) on.add(focus);
    const night = sc.sky === 'night';
    const W = 640, H = 300, rx = 220, rw = 200;
    const carX = sc.parked || sc.breakdown ? 400 : 370, carY = 220;
    const car = (x, y, color, rot = 0, extra = '') => `<g transform="translate(${x} ${y}) rotate(${rot})">${extra}
      <rect x="-17" y="-30" width="34" height="60" rx="8" fill="${color}" stroke="#000" stroke-opacity=".3"/>
      <rect x="-12" y="-21" width="24" height="11" rx="3" fill="#d0ebff" opacity=".9"/><rect x="-12" y="15" width="24" height="7" rx="2" fill="#d0ebff" opacity=".6"/></g>`;
    const blinkAnim = '<animate attributeName="opacity" values="1;.1;1" dur="1s" repeatCount="indefinite"/>';
    let s = `<rect width="${W}" height="${H}" fill="${night ? '#111827' : '#cfe3b4'}"/>`;
    s += `<rect x="${rx}" y="0" width="${rw}" height="${H}" fill="${night ? '#2b3242' : '#5f6672'}"/>`;
    s += `<line x1="320" y1="0" x2="320" y2="${H}" stroke="#fff" stroke-opacity="${night ? .5 : .9}" stroke-width="4" stroke-dasharray="22 18"/>`;
    if (sc.weather === 'wet') s += Array.from({ length: 14 }, (_, i) => `<rect x="${235 + (i * 53) % 170}" y="${(i * 71) % 290}" width="26" height="5" rx="2" fill="#74c0fc" opacity=".35"/>`).join('');
    if (sc.town) s += [30, 130, 230].map((y) => `<circle cx="205" cy="${y}" r="38" fill="#ffe066" opacity=".16"/><circle cx="435" cy="${y + 50}" r="38" fill="#ffe066" opacity=".16"/><circle cx="205" cy="${y}" r="5" fill="#ffe066"/><circle cx="435" cy="${y + 50}" r="5" fill="#ffe066"/>`).join('');
    if (sc.tunnel) s += `<rect x="${rx - 30}" y="0" width="${rw + 60}" height="150" fill="#000" opacity=".55"/><rect x="${rx - 30}" y="146" width="${rw + 60}" height="8" fill="#495057"/>`
      + [30, 80, 125].map((y) => `<circle cx="320" cy="${y}" r="4" fill="#ffd43b" opacity=".8"/>`).join('');
    // other road users
    if (sc.other === 'oncoming') s += `<polygon points="255,100 285,100 330,200 215,195" fill="#fff3bf" opacity=".35"/>` + car(270, 70, '#e03131', 180);
    if (sc.other === 'following') s += car(370, 95, '#868e96', 0, '<circle cx="-12" cy="29" r="5" fill="#ff3b3b"/><circle cx="12" cy="29" r="5" fill="#ff3b3b"/>');
    if (sc.other === 'queue') s += [100, 25].map((y) => car(370, y, '#868e96', 0, '<circle cx="-12" cy="29" r="6" fill="#ff1f1f"/><circle cx="12" cy="29" r="6" fill="#ff1f1f"/>')).join('') + car(270, 60, '#868e96', 0);
    // weather first, so our beams stay visible through it
    if (sc.weather === 'fog') s += `<rect width="${W}" height="${H}" fill="#e9ecef" opacity=".7"/>`;
    if (sc.weather === 'rain') s += `<rect width="${W}" height="${H}" fill="#adb5bd" opacity=".35"/>` + Array.from({ length: 60 }, (_, i) => { const x = (i * 97) % W, y = (i * 53) % H; return `<line x1="${x}" y1="${y}" x2="${x - 6}" y2="${y + 16}" stroke="#e7f5ff" stroke-width="2" opacity=".7"/>`; }).join('');
    if (sc.weather === 'snow') s += `<rect width="${W}" height="${H}" fill="#f8f9fa" opacity=".45"/>` + Array.from({ length: 70 }, (_, i) => `<circle cx="${(i * 89) % W}" cy="${(i * 47) % H}" r="${2 + (i % 3)}" fill="#fff"/>`).join('');
    // our beams
    const fy = carY - 30;
    if (on.has('high')) s += `<polygon points="${carX - 15},${fy} ${carX + 15},${fy} ${carX + 85},0 ${carX - 85},0" fill="#e7f5ff" opacity="${night ? .45 : .3}"/>`;
    if (on.has('low')) s += `<polygon points="${carX - 15},${fy} ${carX + 15},${fy} ${carX + 85},${fy - 95} ${carX - 60},${fy - 85}" fill="#fff3bf" opacity="${night ? .6 : .45}"/>`;
    if (on.has('ffog')) s += `<polygon points="${carX - 18},${fy + 4} ${carX + 18},${fy + 4} ${carX + 110},${fy - 45} ${carX - 110},${fy - 45}" fill="#fff9db" opacity=".55"/>`;
    if (on.has('drl')) s += `<rect x="${carX - 15}" y="${fy - 3}" width="9" height="4" rx="2" fill="#fff"/><rect x="${carX + 6}" y="${fy - 3}" width="9" height="4" rx="2" fill="#fff"/>`;
    // our car + its small lights
    let lamps = '';
    if (on.has('pos') || on.has('low') || on.has('high')) lamps += '<circle cx="-12" cy="-29" r="4" fill="#ffe066"/><circle cx="12" cy="-29" r="4" fill="#ffe066"/><circle cx="-12" cy="29" r="4" fill="#ff6b6b"/><circle cx="12" cy="29" r="4" fill="#ff6b6b"/>';
    if (on.has('rfog')) lamps += '<circle cx="-11" cy="31" r="20" fill="#ff2b2b" opacity=".5"/><circle cx="-11" cy="30" r="5" fill="#ff2b2b"/>';
    if (on.has('hazard')) lamps += [[-17, -27], [17, -27], [-17, 27], [17, 27]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="#ffa94d">${blinkAnim}</circle>`).join('');
    if (on.has('blink')) lamps += [[17, -27], [17, 27]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="#ffa94d">${blinkAnim}</circle>`).join('');
    s += car(carX, carY, '#2448b8', 0, lamps);
    if (sc.turning || on.has('blink')) s += `<path d="M${carX} ${carY - 40} Q${carX} 110 ${carX + 90} 95" fill="none" stroke="#ffd43b" stroke-width="5" stroke-dasharray="10 8"/>`;
    if (sc.breakdown) s += `<g transform="translate(${carX} 292)"><path d="M0 -26 L16 2 H-16 Z" fill="#fff" stroke="#e03131" stroke-width="5"/></g>`;
    return `<svg class="lscene" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(sit.title)}">${s}</svg>`;
  }

  const USE_LABEL = { yes: _t('شعلو'), opt: _t('حسب الحالة'), no: _t('لا'), '': '—' };
  const getLight = (id) => LIGHTS?.lights.find((l) => l.id === id);
  const getSit = (id) => LIGHTS?.situations.find((s) => s.id === id) || LIGHTS?.situations[0];
  const lightsPractice = () => {
    const n = QBANK.filter((q) => q.topic === 'lights').length;
    return `<button class="btn btn-primary btn-block" data-act="practice" data-id="lights">${_t('{0} تدرب على {1} سؤال فالأضواء', icon('bolt', 18), n)}</button>`;
  };

  function viewLights() {
    const L = LIGHTS;
    return `
      ${topbar(_t('الأضواء'))}
      <section class="content lights">
        <div class="lg-hero">
          ${lightScene(getSit('country-night'))}
          <div class="lg-hero-txt"><h2>${_t('أشمن ضو؟ وفوقاش؟')}</h2><p>${_t('كل ضو: الرمز ديالو فالطابلو، شنو كيدير، وفاش كتحتاجو.')}</p></div>
        </div>
        <button class="banner lg-sim-btn" data-act="lights-sim">
          <span class="tile-icon">${icon('target', 24)}</span>
          <span class="grow"><b>${_t('جرب: ختار الحالة وشوف الأضواء')}</b><small>${_t('الليل، الضباب، الشتا، النفق… شنو خاصك تشعل؟')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <h2 class="section-title">${_t('أنواع الأضواء ({0})', L.lights.length)}</h2>
        <nav class="lg-grid">${L.lights.map((l) => `
          <button class="lg-card" data-act="light" data-id="${l.id}">
            <span class="dash">${lightSymbol(l.id, 38)}</span>
            <b>${esc(l.title)}</b><small>${esc(l.short)}</small>
          </button>`).join('')}
        </nav>
        <button class="btn btn-ghost btn-block" data-act="lights-table">${_t('{0} الجدول الكامل: الأضواء × الحالات', icon('tests', 18))}</button>
        <div class="card lg-colors">
          ${_t('<b>ألوان الرموز فالطابلو</b>\n          {0}', L.colors.map((c) => `<div class="lg-color"><i style="background:${c.c}"></i><span><b>${c.t}</b> ${esc(c.d)}</span></div>`).join(''))}
        </div>
        <div class="card lg-colors">
          ${_t('<b>ضوايات كيشعلو بوحدهم</b>\n          {0}', L.rear.map((r) => `<div class="lg-color"><i style="background:${r.c}"></i><span><b>${esc(r.t)}:</b> ${esc(r.d)}</span></div>`).join(''))}
        </div>
        ${lightsPractice()}
      </section>`;
  }

  function viewLight() {
    const L = LIGHTS.lights;
    const i = Math.max(0, L.findIndex((l) => l.id === state.id));
    const l = L[i], prev = L[i - 1], next = L[i + 1];
    const sits = LIGHTS.situations.filter((s) => s.use[l.id] === 'yes' || s.use[l.id] === 'opt');
    const main = getSit(l.main);
    return `
      ${topbar(esc(l.title))}
      <section class="content lights">
        <div class="lg-detail-head">
          <span class="dash big">${lightSymbol(l.id, 64)}</span>
          <div class="grow"><h2>${esc(l.title)}</h2>${fr(l.fr)}
            <span class="lg-tags">${l.range ? `<span class="lg-tag">${icon('target', 14)} <bdi>${esc(l.range)}</bdi></span>` : ''}<span class="lg-tag" style="--c:${l.color}"><i></i> ${_t('رمز {0}', esc(LIGHTS.colors.find((c) => c.c === l.color)?.t || ''))}</span></span>
          </div>
        </div>
        <figure class="lg-scene">${lightScene(main, l.id)}<figcaption>${main.ic} ${esc(main.title)}</figcaption></figure>
        <p class="lead">${esc(l.what)}</p>
        <div class="card lg-list ok"><b>${_t('{0} إمتى تشعلو', icon('check', 18))}</b><ul>${l.when.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        ${l.never.length ? `<div class="card lg-list no"><b>${_t('{0} إمتى لا', icon('close', 18))}</b><ul>${l.never.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${sits.length ? `<h3 class="section-title">${_t('شوفو فهاد الحالات')}</h3>
        <div class="lg-chips">${sits.map((s) => `<button class="lg-chip" data-act="lights-sim" data-id="${s.id}">${s.ic} ${esc(s.title)}</button>`).join('')}</div>` : ''}
        <div class="actions">
          <button class="btn btn-ghost" data-act="light-step" data-id="${prev ? prev.id : ''}" ${prev ? '' : 'disabled'}>${_t('→ السابق')}</button>
          ${next ? `<button class="btn btn-primary" data-act="light-step" data-id="${next.id}">${esc(next.title)} ←</button>`
                 : `<button class="btn btn-primary" data-act="lights-sim">${_t('جرب الحالات ←')}</button>`}
        </div>
      </section>`;
  }

  function viewLightsSim() {
    const S = LIGHTS.situations;
    const sit = getSit(state.sit);
    const i = S.indexOf(sit);
    const rank = { yes: 0, opt: 1, no: 2 };
    const items = LIGHTS.lights.slice().sort((a, b) => (rank[sit.use[a.id]] ?? 3) - (rank[sit.use[b.id]] ?? 3));
    return `
      ${topbar(_t('جرب الأضواء'))}
      <nav class="lg-sits" aria-label="${_t('الحالات')}">${S.map((s) => `
        <button class="lg-chip ${s === sit ? 'on' : ''}" data-act="sit" data-id="${s.id}" aria-pressed="${s === sit}">${s.ic} ${esc(s.title)}</button>`).join('')}
      </nav>
      <section class="content lights">
        <figure class="lg-scene">${lightScene(sit)}<figcaption>${sit.ic} ${esc(sit.title)}</figcaption></figure>
        <div class="callout info">${esc(sit.note)}</div>
        <div class="lg-panel">${items.map((l) => { const u = sit.use[l.id] || ''; return `
          <button class="lg-item u-${u || 'none'}" data-act="light" data-id="${l.id}">
            <span class="dash">${lightSymbol(l.id, 30)}</span>
            <span class="grow">${esc(l.title)}</span>
            <span class="lg-use">${u === 'yes' ? icon('check', 14) : u === 'no' ? icon('close', 14) : ''} ${USE_LABEL[u]}</span>
          </button>`; }).join('')}
        </div>
        <div class="actions">
          <button class="btn btn-ghost" data-act="sit" data-id="${S[i - 1]?.id || ''}" ${i > 0 ? '' : 'disabled'}>${_t('→ السابقة')}</button>
          <button class="btn btn-primary" data-act="sit" data-id="${S[i + 1]?.id || ''}" ${i < S.length - 1 ? '' : 'disabled'}>${_t('الحالة الجاية ←')}</button>
        </div>
      </section>`;
  }

  function viewLightsTable() {
    const L = LIGHTS.lights;
    const cell = (u) => u ? `<td class="u-${u}" title="${USE_LABEL[u]}">${u === 'yes' ? '✓' : u === 'no' ? '✗' : '~'}</td>` : '<td></td>';
    return `
      ${topbar(_t('جدول الأضواء'))}
      <section class="content lights">
        <p class="lead muted">${_t('كل سطر = حالة. كل عمود = ضو (الرمز ديالو). ضغط على شي حالة باش تشوفها مرسومة.')}</p>
        <div class="lg-legend"><span class="u-yes">${_t('✓ شعلو')}</span><span class="u-opt">${_t('~ حسب الحالة')}</span><span class="u-no">${_t('✗ لا')}</span></div>
        <div class="lg-table-wrap">
          <table class="lg-table">
            <thead><tr><th>${_t('الحالة')}</th>${L.map((l) => `<th title="${esc(l.title)}"><span class="dash sm">${lightSymbol(l.id, 22)}</span></th>`).join('')}</tr></thead>
            <tbody>${LIGHTS.situations.map((s) => `
              <tr data-act="lights-sim" data-id="${s.id}"><th>${s.ic} ${esc(s.title)}</th>${L.map((l) => cell(s.use[l.id])).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="card lg-colors">${_t('<b>الرموز</b>{0}', L.map((l) => `<div class="lg-color"><span class="dash sm">${lightSymbol(l.id, 22)}</span><span>${esc(l.title)}</span></div>`).join(''))}</div>
        ${lightsPractice()}
      </section>`;
  }



  /* ---------------- Driving (السوقان): 3D maneuvers + city ---------------- */
  // Metadata only; the 3D engine (js/drive/*, three.js from CDN) is loaded when a level opens.
  const DRIVE_LEVELS = [
    { id: 'creneau', ic: '🅿️', title: _t('الوقوف بين جوج طوموبيلات'), fr: 'Créneau', desc: _t('دخل لور بين جوج طوموبيلات، موازي للطروطوار.') },
    { id: 'bataille', ic: '🚗', title: _t('الوقوف فبلاصة (لور)'), fr: 'Rangement en bataille', desc: _t('دخل لور لبلاصة بين جوج طوموبيلات.') },
    { id: 'reverse', ic: '↩️', title: _t('المارشاريير'), fr: 'Marche arrière', desc: _t('رجع للور وسط الأقماع، مستقيم ومن بعد منعرج.') },
    { id: 'hill', ic: '⛰️', title: _t('الطلعة'), fr: 'Démarrage en côte', desc: _t('طلع فعقبة 10% بلا ما ترجع للور.') },
    { id: 'circuit', ic: '🔶', title: _t('الدورة'), fr: 'Slalom + stop', desc: _t('دوز بين الأقماع ووقف قبل خط "قف".') },
  ];
  const stars = (n) => `<span class="drv-stars" aria-label="${n || 0}/3">${'★'.repeat(n || 0)}<i>${'★'.repeat(3 - (n || 0))}</i></span>`;

  function viewDrive() {
    const best = P.get('drive.best', {});
    return `
      ${topbar(_t('السوقان'))}
      <section class="content drive">
        <div class="drv-hero">
          <span class="drv-hero-road"></span>
          <div><h2>${_t('سوق فـ 3D')}</h2><p>${_t('تدرب على المناورات ديال الامتحان، ولا سوق فمدينة عامرة بالعلامات.')}</p></div>
        </div>
        <h2 class="section-title">${_t('مناورات الامتحان')}</h2>
        <div class="list">${DRIVE_LEVELS.map((l) => `
          <button class="list-item drv-item" data-act="drive-level" data-id="${l.id}">
            <span class="drv-ic">${l.ic}</span>
            <span class="grow"><b>${esc(l.title)}</b><small>${esc(l.desc)}</small></span>
            ${stars(best[l.id])}
          </button>`).join('')}
        </div>
        <h2 class="section-title">${_t('المدينة')}</h2>
        <button class="card drv-city" data-act="drive-level" data-id="city">
          <span class="drv-city-art" aria-hidden="true">🏙️</span>
          <span class="grow"><b>${_t('سوق فالمدينة')}</b>
            <small>${_t('مدينة صغيرة فيها الضو، قف، ممنوع الوقوف، المدرسة، السبيطار، الموقع السياحي… إلا درتي شي غلطة كنشرحو ليك العلامة. وتقدر تقلب على أي علامة فالخريطة.')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <p class="muted small drv-keys">${_t('على البيسي: ← → الفولان · ↑ الغاز · ↓ الفران · R لور · P فران اليد · Q / E الإشارات · C الكاميرا')}</p>
      </section>`;
  }

  function viewDrivePlay() {
    return `<div class="drive-stage" id="driveStage"><div class="drv-loading"><span class="drv-spin"></span><b>${_t('كيتوجد الطريق…')}</b></div></div>`;
  }

  let driveWorld = null;
  function mountDrive() {
    const stage = document.getElementById('driveStage');
    const id = state.id;
    document.body.classList.add('drv-open');
    import('./drive/index.js?v=30')
      .then((m) => m.start(stage, {
        id, signs: SIGNS, guide: window.PERMIS_SIGN_GUIDE,
        onExit: () => back(),
        onResult: (lid, n) => { const b = P.get('drive.best', {}); b[lid] = Math.max(b[lid] || 0, n); P.set('drive.best', b); },
      }))
      .then((w) => { if (state.screen === 'drive-play' && document.getElementById('driveStage') === stage) driveWorld = w; else w.destroy(); })
      .catch((e) => {
        console.error(e);
        stage.innerHTML = `<div class="drv-loading"><b>${_t('ما قدرناش نحلو الـ 3D')}</b><small>${_t('خاصك الأنترنت فالمرة الأولى، ولا التيليفون ما كيدعمش WebGL.')}</small>
          <button class="btn btn-primary" data-act="back">${_t('رجع')}</button></div>`;
      });
  }
  function unmountDrive() {
    if (driveWorld) { driveWorld.destroy(); driveWorld = null; }
    document.body.classList.remove('drv-open');
  }

  /* ---------------- Signs catalogue (one page, grouped) + sign popup ---------------- */
  const SG = window.PERMIS_SIGN_GUIDE || { groups: {}, signs: {} };
  const sgColor = (gid) => SG.groups[gid]?.color || 'var(--brand-2)';

  // Top-down scene of a sign: our blue car, the road, the sign on its post, allowed / forbidden paths.
  function signScene(s) {
    const sc = SG.signs[s.id]?.scene;
    if (!sc) return '';
    const W = 640, H = 340, ROAD = '#5f6672', GRASS = '#cfe3b4', COL = { ok: '#2fb344', no: '#e03131', wait: '#f08c00', other: '#4dabf7' };
    const u = 'sg' + s.id.replace(/[^a-z0-9]/gi, '');
    let g = '';
    const rect = (x, y, w, h, f, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}" ${extra}/>`;
    const dashV = (x, y1, y2) => `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#fff" stroke-width="4" stroke-dasharray="20 16"/>`;
    const dashH = (y, x1, x2) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#fff" stroke-width="4" stroke-dasharray="20 16"/>`;
    const strokeRoad = (d) => `<path d="${d}" fill="none" stroke="${ROAD}" stroke-width="100"/><path d="${d}" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="20 16"/>`;
    const car = (x, y, rot = 0, c = '#2448b8') => `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="-16" y="-28" width="32" height="56" rx="8" fill="${c}" stroke="#000" stroke-opacity=".25"/><rect x="-11" y="-19" width="22" height="10" rx="3" fill="#d0ebff"/><rect x="-11" y="14" width="22" height="6" rx="2" fill="#d0ebff" opacity=".7"/></g>`;
    const truck = (x, y, rot = 0, c = '#e8590c') => `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="-19" y="-48" width="38" height="24" rx="6" fill="${c}"/><rect x="-14" y="-44" width="28" height="9" rx="2" fill="#d0ebff"/><rect x="-21" y="-22" width="42" height="74" rx="4" fill="#dee2e6" stroke="#868e96"/></g>`;
    const emo = (e, x, y, size = 32) => `<circle cx="${x}" cy="${y}" r="${Math.round(size * .62)}" fill="#fff" opacity=".55"/><text x="${x}" y="${y}" font-size="${Math.round(size * 1.35)}" text-anchor="middle" dominant-baseline="central">${e}</text>`;
    const xmark = (x, y) => `<g transform="translate(${x} ${y})"><circle r="15" fill="#fff" stroke="${COL.no}" stroke-width="4"/><path d="M-6 -6 L6 6 M6 -6 L-6 6" stroke="${COL.no}" stroke-width="4" stroke-linecap="round"/></g>`;
    const special = { 'hill-down': 1, 'hill-up': 1, gauge: 1 };

    // ---- background + road
    g += rect(0, 0, W, H, GRASS);
    const vroad = (y1 = -10, y2 = H + 10) => rect(270, y1, 100, y2 - y1, ROAD);
    switch (sc.road) {
      case 'straight': g += vroad() + dashV(320, -10, H); break;
      case 'cross': g += vroad() + rect(-10, 130, W + 20, 100, ROAD) + dashV(320, 235, H) + dashV(320, -10, 125) + dashH(180, -10, 265) + dashH(180, 375, W); break;
      case 'side-r': g += vroad() + rect(370, 130, W, 100, ROAD) + dashV(320, -10, H) + dashH(180, 375, W); break;
      case 'curve-r': g += strokeRoad('M320 380 L320 250 Q320 150 420 150 L660 150'); break;
      case 'curve-l': g += strokeRoad('M320 380 L320 250 Q320 150 220 150 L-20 150'); break;
      case 's-r': g += strokeRoad('M300 380 C300 250 460 260 460 170 C460 80 300 80 300 -30'); break;
      case 's-l': g += strokeRoad('M340 380 C340 250 180 260 180 170 C180 80 340 80 340 -30'); break;
      case 'narrow': g += `<polygon points="270,${H} 370,${H} 370,230 345,170 345,-10 295,-10 295,170 270,230" fill="${ROAD}"/>` + dashV(320, -10, H); break;
      case 'narrow-r': g += `<polygon points="270,${H} 370,${H} 370,230 340,170 340,-10 270,-10" fill="${ROAD}"/>` + dashV(305, -10, 170) + dashV(320, 230, H); break;
      case 'narrow-l': g += `<polygon points="270,${H} 370,${H} 370,-10 300,-10 300,170 270,230" fill="${ROAD}"/>` + dashV(335, -10, 170) + dashV(320, 230, H); break;
      case 'one-lane': g += rect(0, 120, W, 100, '#74c0fc') + `<polygon points="270,${H} 370,${H} 370,240 345,220 345,120 370,100 370,-10 270,-10 270,100 295,120 295,220 270,240" fill="${ROAD}"/>`
        + rect(287, 120, 6, 100, '#adb5bd') + rect(347, 120, 6, 100, '#adb5bd') + dashV(320, 240, H) + dashV(320, -10, 100); break;
      case 'rail': g += vroad() + dashV(320, 220, H) + dashV(320, -10, 90)
        + Array.from({ length: 22 }, (_, i) => rect(i * 30, 126, 10, 48, '#8d6e63')).join('') + rect(0, 134, W, 5, '#495057') + rect(0, 161, W, 5, '#495057'); break;
      case 'motorway': g += rect(190, -10, 260, H + 20, ROAD) + rect(314, -10, 12, H + 20, '#8ce99a') + dashV(255, -10, H) + dashV(388, -10, H)
        + `<line x1="194" y1="-10" x2="194" y2="${H}" stroke="#fff" stroke-width="4"/><line x1="446" y1="-10" x2="446" y2="${H}" stroke="#fff" stroke-width="4"/>`
        + (sc.end ? rect(190, -10, 260, 120, GRASS, 'opacity=".55"') : ''); break;
      case 'one-way': g += vroad() + dashV(320, -10, H) + [[295, 90], [345, 90], [295, 220]].map(([x, y]) =>
        `<path d="M${x} ${y - 22} l12 16 h-7 v26 h-10 v-26 h-7 z" fill="#fff" opacity=".85" transform="rotate(${sc.arrows === 'down' ? 180 : 0} ${x} ${y})"/>`).join(''); break;
      case 'dead-end': g += vroad(70) + dashV(320, 80, H) + Array.from({ length: 5 }, (_, i) => rect(270 + i * 20, 58, 20, 12, i % 2 ? '#fff' : '#e03131')).join('') + emo('🌳', 250, 30, 34) + emo('🌳', 390, 34, 34); break;
      case 'lot': g += vroad() + dashV(320, -10, H) + rect(375, 60, 250, 210, '#868e96', 'rx="10"')
        + Array.from({ length: 4 }, (_, i) => `<line x1="${430 + i * 50}" y1="70" x2="${430 + i * 50}" y2="130" stroke="#fff" stroke-width="3"/>`).join('')
        + car(455, 100, 0, '#e03131') + car(555, 100, 0, '#2b8a3e') + `<text x="580" y="235" font-size="44" font-weight="900" fill="#fff" text-anchor="middle">P</text>`; break;
      case 'round': g += vroad() + rect(-10, 130, W + 20, 100, ROAD) + `<circle cx="320" cy="170" r="105" fill="${ROAD}"/><circle cx="320" cy="170" r="48" fill="#8ce99a" stroke="#fff" stroke-width="4"/>`
        + `<circle cx="320" cy="170" r="78" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="14 12" opacity=".7"/>`; break;
    }

    // ---- special full scenes (side views and speedometer)
    if (sc.road === 'hill-down' || sc.road === 'hill-up') {
      const down = sc.road === 'hill-down';
      const y0 = down ? 110 : 290, y1 = down ? 290 : 110, ang = (Math.atan2(y1 - y0, W) * 180) / Math.PI;
      const cx = 300, cy = y0 + ((y1 - y0) * cx) / W - 22;
      g = rect(0, 0, W, H, '#d0ebff') + `<polygon points="0,${y0} ${W},${y1} ${W},${H} 0,${H}" fill="#8ce99a"/><line x1="0" y1="${y0}" x2="${W}" y2="${y1}" stroke="${ROAD}" stroke-width="14"/>`
        + `<g transform="translate(${cx} ${cy}) rotate(${ang})"><path d="M-48 8 L-44 -10 Q-30 -30 0 -30 Q24 -30 34 -12 L48 -8 L50 8 Z" fill="#2448b8"/><path d="M-26 -12 Q-20 -25 -2 -25 L-2 -12 Z M4 -25 Q22 -25 28 -12 L4 -12 Z" fill="#d0ebff"/><circle cx="-28" cy="10" r="10" fill="#212529"/><circle cx="30" cy="10" r="10" fill="#212529"/></g>`
        + `<g transform="translate(${cx + 120} ${cy + (down ? 34 : -34) - 30})"><rect x="-34" y="-18" width="68" height="36" rx="10" fill="#fff" stroke="#212529" stroke-width="2"/><text y="7" font-size="20" font-weight="900" text-anchor="middle" direction="ltr">10%</text></g>`;
      return `<svg class="sg-scene" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.name)}">${g}${signPost(s, down ? [80, 50] : [560, 50])}</svg>`;
    }
    if (sc.road === 'gauge') {
      const cx = 320, cy = 250, r = 150, MAX = 140;
      const pt = (v, rr = r) => { const a = Math.PI - (v / MAX) * Math.PI; return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; };
      const arc = (a, b, c) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${c}" stroke-width="24"/>`; };
      let z = '', needle = 50;
      if (sc.max) { z = arc(0, sc.max, COL.ok) + arc(sc.max, MAX, COL.no); needle = sc.max - 6; }
      if (sc.min) { z = arc(0, sc.min, COL.no) + arc(sc.min, MAX, COL.ok); needle = sc.min + 25; }
      if (sc.end) { z = arc(0, MAX, COL.ok); needle = sc.end + 25; }
      const ticks = Array.from({ length: 8 }, (_, i) => { const v = i * 20, [x1, y1] = pt(v, r - 18), [x2, y2] = pt(v, r - 34), [tx, ty] = pt(v, r - 56);
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#212529" stroke-width="3"/><text x="${tx}" y="${ty + 6}" font-size="17" font-weight="700" text-anchor="middle">${v}</text>`; }).join('');
      const [nx, ny] = pt(needle, r - 40);
      const old = sc.end ? (() => { const [x, y] = pt(sc.end, r + 26); return `<g transform="translate(${x} ${y})"><circle r="17" fill="#fff" stroke="#adb5bd" stroke-width="3"/><text y="6" font-size="15" font-weight="800" text-anchor="middle" fill="#868e96">${sc.end}</text><line x1="-14" y1="12" x2="14" y2="-12" stroke="#495057" stroke-width="3"/></g>`; })() : '';
      g = rect(0, 0, W, H, '#f1f3f5') + `<circle cx="${cx}" cy="${cy}" r="${r + 14}" fill="#fff"/>` + z + ticks + old
        + `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="#212529" stroke-width="6" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="12" fill="#212529"/>`
        + `<text x="${cx}" y="${cy + 50}" font-size="18" font-weight="700" text-anchor="middle" fill="#495057" direction="ltr">km/h</text>`;
      return `<svg class="sg-scene" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.name)}">${g}${signPost(s, [560, 70])}</svg>`;
    }

    // ---- marks on the road
    for (const [k, ...a] of sc.add || []) {
      switch (k) {
        case 'zebra': g += Array.from({ length: 6 }, (_, i) => rect(276 + i * 16, a[0] - 22, 10, 44, '#fff')).join(''); break;
        case 'bump': g += Array.from({ length: 10 }, (_, i) => rect(270 + i * 10, a[0] - 9, 10, 18, i % 2 ? '#fff' : '#fab005')).join(''); break;
        case 'dip': g += `<ellipse cx="320" cy="${a[0]}" rx="50" ry="16" fill="#343a40"/><ellipse cx="320" cy="${a[0] - 4}" rx="36" ry="8" fill="#212529"/>`; break;
        case 'slip': g += `<path d="M330 ${a[0] + 60} q-24 -20 0 -40 t0 -40 t0 -40 M350 ${a[0] + 60} q-24 -20 0 -40 t0 -40 t0 -40" fill="none" stroke="#212529" stroke-width="5" opacity=".55"/>` + emo('💧', 300, a[0] - 10, 22) + emo('💧', 360, a[0] + 30, 18); break;
        case 'gravel': g += Array.from({ length: 16 }, (_, i) => `<circle cx="${a[0] - 40 + (i * 37) % 80}" cy="${a[1] + (i * 23) % 60}" r="${2 + (i % 3)}" fill="#868e96"/>`).join(''); break;
        case 'cliff': g += `<polygon points="370,-10 470,-10 430,120 460,200 410,${H} 370,${H}" fill="#a1887f"/>`; break;
        case 'rock': g += `<polygon points="${a[0] - 14},${a[1] + 10} ${a[0] - 8},${a[1] - 10} ${a[0] + 10},${a[1] - 12} ${a[0] + 16},${a[1] + 8}" fill="#6d4c41"/>`; break;
        case 'trees': g += [[200, 60], [230, 200], [450, 90], [470, 250], [190, 300]].map(([x, y]) => emo('🌲', x, y, 40)).join(''); break;
        case 'wind': g += [80, 170, 260].map((y) => `<path d="M30 ${y} q60 -24 120 0 t100 0" fill="none" stroke="#4dabf7" stroke-width="6" stroke-linecap="round" marker-end="url(#${u}-other)"/>`).join(''); break;
        case 'barrier': g += `${rect(200, a[0] - 6, 115, 12, '#fff', 'rx="5"')}${Array.from({ length: 5 }, (_, i) => rect(205 + i * 22, a[0] - 6, 11, 12, '#e03131')).join('')}<circle cx="200" cy="${a[0]}" r="9" fill="#212529"/>`
          + `${rect(325, a[0] - 6, 115, 12, '#fff', 'rx="5"')}${Array.from({ length: 5 }, (_, i) => rect(330 + i * 22, a[0] - 6, 11, 12, '#e03131')).join('')}<circle cx="440" cy="${a[0]}" r="9" fill="#212529"/>`; break;
        case 'train': g += `<g transform="translate(140 ${a[0]})"><rect x="-150" y="-24" width="300" height="48" rx="14" fill="${a[1] || '#e03131'}"/>${Array.from({ length: 7 }, (_, i) => rect(-130 + i * 38, -12, 24, 24, '#d0ebff', 'rx="4"')).join('')}</g>`
          + `<path d="M300 ${a[0]} h40" stroke="${COL.other}" stroke-width="6" marker-end="url(#${u}-other)"/>`; break;
        case 'cones': g += [[a[0] - 18, a[1] + 40], [a[0], a[1]], [a[0] + 18, a[1] - 40], [a[0] + 18, a[1] + 10]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9" fill="#ff922b" stroke="#fff" stroke-width="3"/>`).join(''); break;
        case 'stopline': g += rect(322, 236, 48, 8, '#fff'); break;
        case 'yieldline': g += Array.from({ length: 4 }, (_, i) => rect(324 + i * 12, 236, 8, 8, '#fff')).join('') + Array.from({ length: 3 }, (_, i) => `<polygon points="${330 + i * 14},262 ${340 + i * 14},262 ${335 + i * 14},252" fill="#fff"/>`).join(''); break;
        case 'island': g += `<rect x="${a[0] - 13}" y="${a[1] - 45}" width="26" height="90" rx="13" fill="#8ce99a" stroke="#fff" stroke-width="3"/>`; break;
        case 'bridge': g += rect(0, a[0] - 20, W, 40, '#495057') + rect(0, a[0] - 22, W, 5, '#adb5bd') + `<text x="150" y="${a[0] + 8}" font-size="20" font-weight="800" fill="#fff" text-anchor="middle">${_t('4,5 م')}</text>`; break;
        case 'bikelane': g += rect(372, -10, 40, H + 20, '#2f9e44', 'opacity=".55"'); break;
        case 'bay': g += rect(370, 70, 50, 170, ROAD, 'rx="6"'); break;
        case 'bus': g += `<g transform="translate(${a[0]} ${a[1]})"><rect x="-19" y="-55" width="38" height="110" rx="8" fill="#fab005"/>${Array.from({ length: 4 }, (_, i) => rect(-13, -44 + i * 24, 26, 14, '#d0ebff', 'rx="3"')).join('')}</g>` + emo('🧍', 440, 120, 28) + emo('🧍', 440, 170, 28); break;
        case 'horn': g += emo('📢', a[0], a[1], 34) + `<line x1="${a[0] - 22}" y1="${a[1] + 22}" x2="${a[0] + 22}" y2="${a[1] - 22}" stroke="${COL.no}" stroke-width="6" stroke-linecap="round"/>`; break;
      }
    }

    // ---- our paths
    const PATH = {
      straight: { d: 'M345 268 L345 30', x: [345, 110] },
      short: { d: 'M345 268 L345 110', x: [345, 160] },
      narrow: { d: 'M345 268 L345 235 L333 175 L333 30' },
      'narrow-r': { d: 'M345 268 L345 235 L322 175 L322 30' },
      stop: { d: 'M345 268 L345 250', x: null },
      right: { d: 'M345 268 L345 225 Q345 205 365 205 L615 205', x: [530, 205] },
      left: { d: 'M345 268 L345 175 Q345 155 325 155 L25 155', x: [120, 155] },
      uturn: { d: 'M345 268 L345 190 Q345 140 320 140 Q295 140 295 190 L295 300', x: [320, 140] },
      overtake: { d: 'M345 268 C345 215 295 220 295 150 C295 80 345 90 345 25', x: [295, 150] },
      'curve-r': { d: 'M345 268 L345 250 Q345 175 420 175 L620 175' },
      'curve-l': { d: 'M345 268 L345 250 Q345 125 220 125 L20 125' },
      's-r': { d: 'M322 268 C322 230 482 250 482 170 C482 80 322 80 322 10' },
      's-l': { d: 'M362 268 C362 230 202 250 202 170 C202 80 362 80 362 10' },
      round: { d: 'M345 268 L347 243 A78 78 0 0 0 347 97 L345 20' },
      'keep-left': { d: 'M345 268 L345 235 Q345 215 305 205 L305 120 Q305 100 345 90 L345 20' },
      lot: { d: 'M345 268 L345 210 Q345 190 380 190 L470 190' },
      mw: { d: 'M418 268 L418 25' },
    };
    const line = (d, st, x) => `<path d="${d}" fill="none" stroke="${COL[st]}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${st === 'ok' ? '0' : '14 10'}" marker-end="url(#${u}-${st})" opacity="${st === 'no' ? .9 : 1}"/>`
      + (st === 'no' && x ? xmark(x[0], x[1]) : '');
    const add = sc.add || [];
    add.filter(([k]) => k === 'path').forEach(([, d, st, x]) => { g += line(d, st, x); });
    const me = sc.me || [];
    // forbidden first so the allowed arrows stay on top
    [...me].sort((a, b) => (a[1] === 'no' ? -1 : 1) - (b[1] === 'no' ? -1 : 1)).forEach(([k, st]) => { const p = PATH[k]; if (p) g += line(p.d, st, p.x); });
    if (me.some(([, st]) => st === 'wait')) g += emo('✋', 298, 262, 24);
    // other vehicles and people on top of the road
    add.forEach(([k, ...a]) => {
      if (k === 'car') g += car(a[0], a[1], a[2], a[3]);
      else if (k === 'truck') g += truck(a[0], a[1], a[2]);
      else if (k === 'emo') g += emo(a[0], a[1], a[2], a[3]);
      else if (k === 'xmark') g += xmark(a[0], a[1]);
    });
    if (me.length) { const m = /^M(\d+) (\d+)/.exec(PATH[me[0][0]].d); g += car(+m[1], +m[2] + 32); }

    const defs = Object.entries(COL).map(([k, c]) => `<marker id="${u}-${k}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="${c}"/></marker>`).join('');
    const pos = sc.sign || (sc.road === 'motorway' ? [490, 230] : special[sc.road] ? [560, 60] : [410, 250]);
    return `<svg class="sg-scene" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.name)}"><defs>${defs}</defs>${g}${signPost(s, pos)}</svg>`;
  }

  function signPost(s, [x, y]) {
    return `<g><line x1="${x}" y1="${y}" x2="${x}" y2="${y + 52}" stroke="#495057" stroke-width="5" stroke-linecap="round"/>
      <circle cx="${x}" cy="${y}" r="30" fill="#fff" opacity=".85"/><image href="${s.img}" x="${x - 26}" y="${y - 26}" width="52" height="52"/></g>`;
  }

  function viewSigns() {
    const filter = state.filter || 'all';
    const items = P.get('items', {});
    const groups = SIGNS.groups.map((g) => ({ ...g, list: SIGNS.signs.filter((s) => s.group === g.id) }));
    const shown = filter === 'all' ? groups : groups.filter((g) => g.id === filter);
    const cell = (s) => {
      const h = items['s:' + s.id];
      const mark = h ? (h.at(-1) ? `<span class="sign-mark ok" aria-label="${_t('عرفتيها')}">✓</span>` : `<span class="sign-mark bad" aria-label="${_t('غلطتي فيها')}">✗</span>`) : '';
      return `<button class="sign-cell" data-act="sign-pop" data-id="${esc(s.id)}" aria-haspopup="dialog">${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`;
    };
    return `
      ${topbar(_t('علامات المرور'))}
      <nav class="sg-nav" aria-label="${_t('أنواع العلامات')}">
        <button class="sg-chip ${filter === 'all' ? 'on' : ''}" data-act="sg-filter" data-id="all">${_t('الكل <em>{0}</em>', SIGNS.signs.length)}</button>
        ${groups.map((g) => `<button class="sg-chip ${filter === g.id ? 'on' : ''}" style="--c:${sgColor(g.id)}" data-act="sg-filter" data-id="${g.id}"><i></i>${esc(SG.groups[g.id]?.short || g.title)} <em>${g.list.length}</em></button>`).join('')}
      </nav>
      <section class="content">
        ${shown.map((g) => `
        <section class="sg-sec" style="--c:${sgColor(g.id)}">
          <header class="sg-head">
            <div class="grow"><h2>${esc(g.title)}</h2>${fr(g.fr)}</div>
            <span class="sg-count">${g.list.length}</span>
          </header>
          <p class="sg-rule">${esc(g.rule)}${SG.groups[g.id]?.tip ? ` ${esc(SG.groups[g.id].tip)}` : ''}</p>
          <div class="sign-grid">${g.list.map(cell).join('')}</div>
          ${filter !== 'all' ? `<button class="btn btn-primary btn-block" data-act="practice" data-id="sign:${g.id}">${_t('{0} امتحن راسك فـ{1}', icon('bolt', 18), esc(SG.groups[g.id]?.short || g.title))}</button>` : ''}
        </section>`).join('')}
        <button class="banner" data-act="signs-quiz">
          <span class="banner-signs">${['stop', 'no-entry', 'curve-right'].map((id) => `<span class="sign-svg">${getSign(id)?.svg || ''}</span>`).join('')}</span>
          <span class="grow"><b>${_t('امتحن راسك فالعلامات')}</b><small>${_t('{0} علامات عشوائية، 4 اختيارات لكل وحدة', CONFIG.signsQuizLength)}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
      </section>`;
  }

  // Popup under (or above) the tapped sign. Closes on outside tap, page scroll, resize, Escape or navigation.
  let signPop = null;
  function closeSignPop(now = false) {
    const p = signPop;
    if (!p) return;
    signPop = null;
    document.querySelectorAll('.sign-cell.is-active').forEach((c) => c.classList.remove('is-active'));
    if (now) { p.remove(); return; }
    p.classList.remove('open');
    setTimeout(() => p.remove(), 200);
  }
  function openSignPop(cell, id) {
    const same = signPop?.dataset.id === id;
    closeSignPop(true);
    if (same) return;
    const s = getSign(id), g = getGroup(s.group), G = SG.signs[id] || {};
    const el = document.createElement('div');
    el.className = 'sp-pop';
    el.dataset.id = id;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', s.name);
    el.style.setProperty('--c', sgColor(s.group));
    el.innerHTML = `
      <span class="sp-arrow"></span>
      <div class="sp-scroll">
        <div class="sp-head">
          <span class="sign-svg">${s.svg}</span>
          <div class="grow"><span class="sp-tag">${esc(SG.groups[s.group]?.short || g.title)} · <bdi>${esc(s.code)}</bdi></span><h3>${esc(s.name)}</h3>${fr(s.fr)}</div>
        </div>
        <p class="sp-desc">${esc(s.desc)}</p>
        ${signScene(s) ? `<figure class="sp-fig">${signScene(s)}<figcaption><span class="k ok"></span>${_t('مسموح')} <span class="k no"></span>${_t('ممنوع')} <span class="k wait"></span>${_t('نقص / تسنا')}</figcaption></figure>` : ''}
        ${G.do?.length ? `<div class="sp-do"><b>${_t('{0} شنو خاصك دير', icon('check', 16))}</b><ul>${G.do.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      </div>`;
    document.body.appendChild(el);
    cell.classList.add('is-active');
    signPop = el;

    const r = cell.getBoundingClientRect();
    const frame = (document.querySelector('.phone') || document.body).getBoundingClientRect();
    const topLimit = (document.querySelector('.sg-nav')?.getBoundingClientRect().bottom ?? 68) + 8;
    const m = 10, width = Math.min(frame.width - 2 * m, 460), left = frame.left + (frame.width - width) / 2;
    const below = innerHeight - r.bottom >= r.top - topLimit;
    const space = below ? innerHeight - r.bottom - 14 - m : r.top - topLimit - 14;
    el.style.left = left + 'px';
    el.style.width = width + 'px';
    el.querySelector('.sp-scroll').style.maxHeight = Math.max(200, space) + 'px';
    if (below) el.style.top = r.bottom + 10 + 'px'; else el.style.bottom = innerHeight - r.top + 10 + 'px';
    const ax = Math.min(Math.max(r.left + r.width / 2 - left, 24), width - 24);
    el.style.setProperty('--ax', ax + 'px');
    el.classList.add(below ? 'below' : 'above');
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
  }
  document.addEventListener('pointerdown', (e) => {
    if (signPop && !signPop.contains(e.target) && !e.target.closest('[data-act="sign-pop"]')) closeSignPop();
  });
  window.addEventListener('scroll', () => closeSignPop(), { passive: true });
  window.addEventListener('resize', () => closeSignPop(true));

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
            const mark = h ? (h.at(-1) ? `<span class="sign-mark ok" aria-label="${_t('عرفتيها')}">✓</span>` : `<span class="sign-mark bad" aria-label="${_t('غلطتي فيها')}">✗</span>`) : '';
            return `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}">
              ${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span>
            </button>`;
          }).join('')}
        </div>
        <button class="btn btn-primary btn-block" data-act="practice" data-id="sign:${esc(g.id)}">${_t('{0} امتحن راسك فهاد النوع', icon('bolt', 18))}</button>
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
          <button class="btn btn-ghost" data-act="sign-step" data-id="${list[i - 1] ? esc(list[i - 1].id) : ''}" ${i > 0 ? '' : 'disabled'}>${_t('→ السابقة')}</button>
          <button class="btn btn-ghost" data-act="sign-step" data-id="${list[i + 1] ? esc(list[i + 1].id) : ''}" ${i < list.length - 1 ? '' : 'disabled'}>${_t('التالية ←')}</button>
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
          <button class="icon-btn" data-act="back" aria-label="${_t('خروج')}">${icon('close')}</button>
          <div class="q-counter">${_t('العلامة {0} / {1}<br>', state.index + 1, total)}<small>${_t('امتحان العلامات')}</small></div>
        </div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
      <section class="content">
        <p class="q-text">${_t('شنو كتعني هاد العلامة؟')}</p>
        <div class="answers">${options}</div>
        ${picked ? `
        <div class="feedback ${ok ? 'ok' : 'bad'}">
          <h3>${ok ? _t('✓ جواب صحيح') : `${_t('✗ الجواب الصحيح: {0}', esc(s.name))}`}</h3>
          <p>${esc(s.desc)}</p>
          <div class="row"><button class="btn btn-primary" data-act="next-sign">${state.index < total - 1 ? _t('العلامة التالية ←') : _t('شوف النتيجة')}</button></div>
        </div>` : ''}
      </section>`;
  }

  function viewSignsResult() {
    const { score, total } = state;
    const pass = score >= Math.round(total * CONFIG.passRatio);
    const wrong = state.results.filter((r) => !r.ok).map((r) => getSign(r.id));
    return `
      ${topbar(_t('نتيجة العلامات'), { act: 'home', iconName: 'home', label: _t('الرئيسية') })}
      <section class="content">
        <div class="card">
          ${scoreRing(score, total, pass)}
          <p class="verdict ${pass ? 'ok' : 'bad'}">${pass ? _t('مزيان بزاف! 👏') : _t('خاصك تراجع العلامات شوية')}</p>
          <p class="muted center small">${_t('+{0} نقطة', score * 10)}</p>
        </div>
        ${wrong.length ? `
          <h3 class="section-title">${_t('العلامات اللي غلطتي فيها')}</h3>
          <div class="sign-grid">${wrong.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>` : ''}
        <div class="actions">
          <button class="btn btn-primary" data-act="signs-retry">${_t('عاود')}</button>
          <button class="btn btn-ghost" data-act="profile">${_t('الملف ديالي')}</button>
        </div>
        <button class="btn btn-ghost btn-block" data-act="home">${_t('الرجوع للرئيسية')}</button>
      </section>`;
  }

  /* ---------------- Mistakes ---------------- */
  function viewMistakes() {
    const { questions, signs } = mistakeQuestions();
    const empty = !questions.length && !signs.length;
    return `
      ${topbar(_t('أخطائي'))}
      <section class="content">
        ${empty ? `
          <div class="card empty">
            <span class="tile-icon" style="--c:var(--ok)">${icon('check', 28)}</span>
            <b>${_t('ما كاين حتى غلط دابا')}</b>
            <p class="muted">${_t('دوز شي امتحان ولا امتحان العلامات، والأسئلة اللي غادي تغلط فيها غادي تبان هنا باش تراجعها. ملي تجاوب عليها صحيح، كتحيد من هنا.')}</p>
            <button class="btn btn-primary" data-act="tests">${_t('بدا امتحان')}</button>
          </div>` : `
          <button class="btn btn-primary btn-block" data-act="train-mistakes">${_t('{0} راجع جميع الأخطاء ({1})', icon('redo', 18), questions.length + signs.length)}</button>`}
        ${questions.length ? `
          <h2 class="section-title">${_t('أسئلة الامتحانات ({0})', questions.length)}</h2>
          <div class="list">${questions.map((q) => `
            <div class="list-item mistake-row">
              ${q.image ? `<img class="series-thumb" src="${esc(q.image)}" alt="">` : `<span class="num">${icon('tests', 20)}</span>`}
              <span class="grow"><b>${esc(q.question)}</b><small>${esc(getTopic(q.topic)?.title || '')}</small></span>
            </div>`).join('')}
          </div>` : ''}
        ${signs.length ? `
          <h2 class="section-title">${_t('العلامات ({0})', signs.length)}</h2>
          <div class="sign-grid">${signs.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>` : ''}
      </section>`;
  }

  /* ---------------- Settings ---------------- */
  // language names stay in their own language and script
  const langSeg = () => `<div class="seg lang-seg" role="group" aria-label="${_t('اللغة')}">
    ${Object.entries(LANG.langs).map(([k, l]) => `<button data-act="set-lang" data-v="${k}" lang="${l.html}" dir="${l.dir}" aria-pressed="${k === LANG.lang}">${l.name}</button>`).join('')}</div>`;
  function viewSettings() {
    const theme = Store.get('theme', 'light');
    const shuffleOn = Store.get('shuffle', false);
    const me = activeProfile();
    return `
      ${topbar(_t('الإعدادات'))}
      <section class="content">
        <button class="list-item" data-act="profiles">
          ${avatarEl(me.avatar, 'md')}
          <span class="grow"><b>${esc(me.name)}</b><small>${_t('بدل ولا زيد ملف')}</small></span>
          <span class="chev">${icon('fwd', 20)}</span>
        </button>
        <div class="card setting lang-setting">
          <div class="grow"><b>${_t('اللغة')}</b><small class="muted">${_t('الدارجة، العربية ولا الأمازيغية')}</small></div>
          ${langSeg()}
        </div>
        <div class="card setting">
          <div class="grow"><b>${_t('المظهر')}</b><small class="muted">${_t('الفاتح هو الافتراضي')}</small></div>
          <div class="seg" role="group" aria-label="${_t('المظهر')}">
            ${THEMES.map((t) => `<button data-act="set-theme" data-v="${t}" aria-pressed="${t === theme}">${THEME_LABEL[t]}</button>`).join('')}
          </div>
        </div>
        <div class="card setting">
          <div class="grow"><b>${_t('خلط ترتيب الأسئلة')}</b><small class="muted">${_t('فالامتحانات والتدريب')}</small></div>
          <button class="switch" role="switch" aria-checked="${shuffleOn}" data-act="shuffle" aria-label="${_t('خلط ترتيب الأسئلة')}"><i></i></button>
        </div>
        <details class="card credits">
          <summary><b>${_t('مصدر صور العلامات')}</b><small class="muted">${_t('العلامات الرسمية ديال المغرب')}</small></summary>
          <p class="muted small">${_t('الصور من Wikimedia Commons (ملفات «MA road sign»، والعلامات اللي هي نفسها ففرنسا من ملفات «France road sign»)، تحت تراخيص CC BY-SA 3.0 / 4.0 وCC0 والملكية العامة.')}</p>
          <ul>${SIGNS.signs.map((x) => `<li><a href="${esc(x.credit.url)}" target="_blank" rel="noopener"><bdi>${esc(x.credit.file)}</bdi></a> — <bdi>${esc(x.credit.author || '—')}</bdi> · <bdi>${esc(x.credit.license)}</bdi></li>`).join('')}</ul>
        </details>
        <button class="btn btn-ghost btn-block text-bad" data-act="reset">${_t('مسح التقدم ديال «{0}»', esc(me.name))}</button>
        <p class="muted small center">${_t('هاد التطبيق للتعلم. القواعد الرسمية هي اللي فمدونة السير (القانون 52.05).')}</p>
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
      case 'infractions': go({ screen: 'infractions' }); break;
      case 'inf-sec': go({ screen: 'inf-sec', id }); break;
      case 'lights': go({ screen: 'lights' }); break;
      case 'drive': go({ screen: 'drive' }); break;
      case 'drive-level': go({ screen: 'drive-play', id }); break;
      case 'light': go({ screen: 'light', id }); break;
      case 'light-step': state.id = id; render(); break;
      case 'lights-sim': go({ screen: 'lights-sim', sit: id || 'day' }); break;
      case 'sit': if (id) { state.sit = id; render(); } break;
      case 'lights-table': go({ screen: 'lights-table' }); break;
      case 'inf-step': state.id = id; render(); break;
      case 'infractions-home': back(); break;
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
        if (confirm(`${_t('واش متأكد بغيتي تمسح الملف ديال «{0}» وجميع النتائج ديالو؟ ما يمكنش ترجعو.', p.name)}`)) { deleteProfile(p.id); resetTo({ screen: 'home' }); }
        break;
      }
      // series quiz
      case 'start': startSeries(el.dataset.series, el.dataset.mode); break;
      case 'toggle': toggle(Number(el.dataset.n)); break;
      case 'clear': clearSelection(); break;
      case 'validate': validate(false); break;
      case 'next': next(); break;
      case 'quit': if (confirm(_t('بغيتي تخرج من الامتحان؟'))) { state.leaving = true; back(); } break;
      case 'restart': restartQuiz(); break;
      case 'retry-wrong': {
        const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
        launchQuiz(wrong, 'train', { type: 'retry' }, _t('عاود الغالطين'), true);
        break;
      }
      case 'review': go({ ...state, screen: 'review', reviewIndex: Number(el.dataset.i) }); break;
      case 'review-step': state.reviewIndex = Number(el.dataset.i); render(); break;
      case 'zoom': openLightbox(currentImage()); break;
      case 'train-mistakes': {
        const m = mistakeQuestions();
        launchQuiz(shuffle([...m.questions, ...m.signs.map(signQuestion)]), 'train', { type: 'mistakes' }, _t('مراجعة الأخطاء'));
        break;
      }
      // custom exam & practice
      case 'custom': go({ screen: 'custom', build: buildCustom() }); break;
      case 'start-custom': launchQuiz(state.build.questions, el.dataset.mode, { type: 'custom' }, _t('امتحان مخصص')); break;
      case 'practice': practiceTopic(id); break;
      case 'category': go({ screen: 'category', id }); break;
      case 'start-category': startCategory(id, el.dataset.mode); break;
      // lessons
      case 'lesson': markRead(id); go({ screen: 'lesson', id }); break;
      case 'lesson-step': markRead(id); state.id = id; render(); break;
      // signs
      case 'sign-group': go({ screen: 'sign-group', id }); break;
      case 'sign-pop': openSignPop(el, id); break;
      case 'sg-filter': state.filter = id; render(); break;
      case 'sign': go({ screen: 'sign', id }); break;
      case 'sign-step': state.id = id; render(); break;
      case 'signs-quiz': startSignsQuiz(SIGNS.signs); break;
      case 'signs-retry': startSignsQuiz(state.poolIds.map(getSign).filter(Boolean), true); break;
      case 'pick-sign': pickSign(id); break;
      case 'next-sign': nextSign(); break;
      // settings
      case 'shuffle': Store.set('shuffle', !Store.get('shuffle', false)); render(); break;
      case 'set-lang': LANG.set?.(el.dataset.v); break;
      case 'set-theme': Store.set('theme', el.dataset.v); applyTheme(el.dataset.v); render(); break;
      case 'reset': {
        const p = activeProfile();
        if (confirm(`${_t('واش متأكد بغيتي تمسح النتائج، الأخطاء والدروس المقروءة ديال «{0}»؟', p.name)}`)) { Store.removePrefix(`p.${p.id}.`); render(); }
        break;
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && signPop) { closeSignPop(); return; }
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
