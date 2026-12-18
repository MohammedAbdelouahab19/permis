/* Permis B: prototype (vanilla JS).
 * Structure kept close to what the Flutter app will need:
 *   DATA    -> data/series.json (window.PERMIS_DATA)       => Flutter: assets + model classes
 *   SIGNS   -> data/signs.js   (window.PERMIS_SIGNS)       => Flutter: svg assets + Sign model
 *   LESSONS -> data/lessons.js (window.PERMIS_LESSONS)     => Flutter: json assets + Lesson model
 *   L()     -> every text in Darija and in Arabic           => Flutter: intl / arb files (ar_MA, ar)
 *   Store   -> localStorage wrapper (global keys)           => Flutter: shared_preferences
 *   P       -> per-profile storage ("permis.p.<id>.<key>")  => Flutter: one box per profile
 *   Stats   -> mastery / readiness computed from answers    => Flutter: a pure Dart service
 *   Voice   -> recorded audio of the question, else TTS     => Flutter: just_audio + flutter_tts
 *   Offline -> sw.js caches pictures, signs and audio       => Flutter: assets in the app bundle
 *   Nav     -> screen stack + browser history (back works)  => Flutter: Navigator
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

  const DATA = window.PERMIS_DATA || { questions: [], series: [], signSeries: [], categories: [], videos: [] };
  if (DATA.passMark && DATA.examSize) { CONFIG.passRatio = DATA.passMark / DATA.examSize; CONFIG.examSize = DATA.examSize; }
  const SIGNS = window.PERMIS_SIGNS || { groups: [], signs: [] };
  const LESSONS = window.PERMIS_LESSONS || [];
  const RULES = window.PERMIS_RULES || [];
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

  /* ---------------- Language: Darija (default) or Arabic ---------------- */
  const LANGS = { dar: 'الدارجة', ar: 'العربية' };
  let lang = Store.get('lang', 'dar');
  const L = (dar, ar) => (lang === 'ar' ? ar : dar);

  /* ---------------- Profiles ----------------
   * A profile is shown as a monogram (first letter of the name) on a color, like iOS Contacts.
   * The ids are the old avatar ids, so profiles made before keep their color. */
  const AVATARS = [
    { id: 'car', c: '#0E6B4A' }, { id: 'taxi', c: '#E2A62B' }, { id: 'moto', c: '#CF6A43' }, { id: 'bus', c: '#1B8A8F' },
    { id: 'lion', c: '#8E5BD0' }, { id: 'fox', c: '#D9467A' }, { id: 'cat', c: '#3E5BA8' }, { id: 'panda', c: '#5F6F68' },
    { id: 'eagle', c: '#A2724E' }, { id: 'star', c: '#1FA463' }, { id: 'rocket', c: '#E5484D' }, { id: 'grad', c: '#2D8FD5' },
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
  const getSign = (id) => SIGNS.signs.find((s) => s.id === id);
  const getGroup = (id) => SIGNS.groups.find((g) => g.id === id);
  const getLesson = (id) => LESSONS.find((l) => l.id === id);
  const fr = (t) => `<span class="fr"><bdi>${esc(t)}</bdi></span>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtDate = (t) => new Date(t).toLocaleDateString('ar-MA', { day: 'numeric', month: 'short' });
  const monogram = (name) => esc(([...String(name || '').trim()][0] || '?').toUpperCase());

  // Line icons drawn like SF Symbols (24x24, round caps). Chevrons are for a right-to-left layout.
  const ICONS = {
    back: '<path d="m9 5 7 7-7 7"/>',
    fwd: '<path d="m15 5-7 7 7 7"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    tests: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    book: '<path d="M12 6.5C10 5 7.5 4.5 4 4.5v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-14c-3.5 0-6 .5-8 2z"/><path d="M12 6.5v14"/>',
    sign: '<path d="M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17v.01"/>',
    bolt: '<path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z"/>',
    redo: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13"/>',
    flame: '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 .8 1.2 1.5 1.8 2.5 2C12 8 11 6 12 3z"/>',
    sound: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M10.5 8v5M8 10.5h5"/>',
    chart: '<path d="M5 20V11M12 20V4M19 20v-7"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2v.5h5V16c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
    car: '<path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M4 12h16v4.5H4z"/><circle cx="7.5" cy="17.5" r="1.6"/><circle cx="16.5" cy="17.5" r="1.6"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20.5h7M10 17h4v3.5h-4z"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
    shuffle: '<path d="M4 7h3c4 0 6 10 10 10h3M4 17h3c1.5 0 2.7-1.4 3.7-3M14 9.5c.9-1.5 1.8-2.5 3-2.5h3M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5"/>',
    motion: '<path d="M4 8h9M4 12h13M4 16h7"/><path d="m16 5 4 3-4 3"/>',
    download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
    photo: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.01"/>',
  };
  const icon = (name, size = 22, sw = 2) => `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const avatarEl = (p, cls = 'md') => `<span class="avatar ${cls}" style="--c:${getAvatar(p?.avatar).c}" aria-hidden="true">${monogram(p?.name)}</span>`;
  const badge = (name, size = 16) => `<span class="badge-ico">${icon(name, size, 2.6)}</span>`;
  const chip = (ic, text) => `<span class="chip">${icon(ic, 15, 2.2)}${text}</span>`;

  /* ---------------- Building blocks (iOS: navigation bar, inset grouped lists) ---------------- */
  // collapsible: the page starts with a large title, the bar shows the small one once it is scrolled away.
  function nav(title, { back = true, backLabel = null, collapsible = false, start = '', end = '', cls = '' } = {}) {
    const label = backLabel ?? L('رجوع', 'رجوع');
    const left = back ? `<button class="nav-back" data-act="back" aria-label="${label}">${icon('back', 24, 2.4)}<span>${label}</span></button>` : start;
    return `
      <header class="nav ${collapsible ? 'collapsible' : ''} ${cls}">
        <div class="nav-side">${left}</div>
        <div class="nav-title">${title}</div>
        <div class="nav-side end">${end}</div>
      </header>`;
  }
  const largeTitle = (t, cls = '') => `<h1 class="large-title ${cls}">${t}</h1>`;
  const section = (header, body, footer = '') => `
    <section class="section">
      ${header ? `<h2 class="section-header">${header}</h2>` : ''}
      ${body}
      ${footer ? `<p class="section-footer">${footer}</p>` : ''}
    </section>`;
  const group = (rows, cls = '') => `<div class="group ${cls}">${rows}</div>`;
  function row({ act, id, ic, color, lead = '', title, sub = '', value = null, chev = true, cls = '', attrs = '', tail = '' }) {
    const tag = act ? 'button' : 'div';
    return `
      <${tag} class="row ${cls}" ${act ? `data-act="${act}"` : ''} ${id != null ? `data-id="${esc(id)}"` : ''} ${attrs}>
        ${ic ? `<span class="row-icon" style="--c:${color}">${icon(ic, 18, 2.2)}</span>` : ''}${lead}
        <span class="row-text"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>
        ${value != null ? `<span class="row-value">${value}</span>` : ''}${tail}
        ${chev && act ? `<span class="chev">${icon('fwd', 18, 2.4)}</span>` : ''}
      </${tag}>`;
  }
  const switchEl = (act, on, label, disabled = false) => `<button class="switch" role="switch" aria-checked="${on}" data-act="${act}" aria-label="${label}" ${disabled ? 'disabled' : ''}><i></i></button>`;
  const langSeg = () => `<div class="seg" role="group" aria-label="اللغة">${Object.entries(LANGS).map(([k, t]) => `<button data-act="set-lang" data-v="${k}" aria-pressed="${k === lang}">${t}</button>`).join('')}</div>`;

  /* ---------------- Theme (light by default) ---------------- */
  const THEMES = ['light', 'dark', 'auto'];
  const themeLabel = (t) => ({ light: L('فاتح', 'فاتح'), dark: L('داكن', 'داكن'), auto: L('أوتوماتيك', 'تلقائي') })[t];
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#07130e' : '#eef4ef');
  }
  applyTheme(Store.get('theme', 'light'));

  /* ---------------- Question bank (series questions + generated sign questions) ---------------- */
  const QBANK = (DATA.questions || []).map((q) => ({ ...q, uid: `q:${q.id}` }));
  const QBY = Object.fromEntries(QBANK.map((q) => [q.id, q]));
  const toSeries = (kind) => (s, i) => ({ ...s, kind, num: i + 1, qs: s.questions.map((id) => QBY[id]).filter(Boolean) });
  const SERIES = (DATA.series || []).map(toSeries('mixed'));
  const SIGN_SERIES = (DATA.signSeries || []).map(toSeries('signs'));
  const getSeries = (id) => SERIES.find((s) => s.id === id) || SIGN_SERIES.find((s) => s.id === id);
  const seriesTitle = (s) => (s.kind === 'signs' ? L(`سلسلة العلامات ${s.num}`, `سلسلة الإشارات ${s.num}`) : L(`السلسلة ${s.num}`, `السلسلة ${s.num}`));
  const HAS_AUDIO = QBANK.some((q) => q.audio);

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
      question: L('شنو كتعني هاد العلامة؟', 'ماذا تعني هذه الإشارة؟'),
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

  // A good level needs enough questions tried, not one lucky answer.
  // A category never answered is never called weak: it is simply not tested yet.
  const levelWord = (l) => ({
    none: L('مازال ما تيستيتي راسك', 'لم تختبر نفسك بعد'), start: L('عاد بديتي', 'بدأت للتو'), weak: L('ضعيف', 'ضعيف'),
    mid: L('متوسط', 'متوسط'), good: L('مزيان', 'جيد'), top: L('ممتاز', 'ممتاز'),
  })[l];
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

  const statusWord = (k) => ({
    new: L('ما بديتيش', 'لم تبدأ'), start: L('عاد بديتي', 'بدأت للتو'), far: L('بعيد', 'بعيد'), progress: L('كتقدم', 'تتقدم'),
    track: L('فالطريق', 'في الطريق'), close: L('قريب', 'قريب'), ready: L('واجد', 'جاهز'),
  })[k];
  const nQ = (n) => L(n === 1 ? 'سؤال واحد' : n === 2 ? 'جوج أسئلة' : n <= 10 ? `${n} أسئلة` : `${n} سؤال`,
    n === 1 ? 'سؤال واحد' : n === 2 ? 'سؤالان' : n <= 10 ? `${n} أسئلة` : `${n} سؤالًا`);
  const names = (list, n = 2) => list.slice(0, n).map((t) => `«${t.title}»`).join('، ');

  // The verdict comes from the categories: ready = a high score in every single one of them. Short sentences only.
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
    const untested = stats.filter((t) => t.level === 'none');
    const started = stats.filter((t) => t.level === 'start');
    const pending = untested.concat(started);
    const value = pct(avg(stats.map((t) => (t.mastery ?? 0) * Math.min(1, t.seen / t.enough))));
    const examsLow = examAvg != null && examAvg < CONFIG.passRatio;

    let key, text;
    if (!seen) { key = 'new'; text = L('دوز أول سلسلة.', 'أكمل أول سلسلة.'); }
    else if (!weak.length && !pending.length && !examsLow) { key = 'ready'; text = L('تقدر تدوز البيرمي.', 'يمكنك اجتياز الامتحان.'); }
    else if (seen < CONFIG.levelFrom) { key = 'start'; text = L(`باقي ${nQ(CONFIG.levelFrom - seen)} باش نعرفو النيفو.`, `بقي ${nQ(CONFIG.levelFrom - seen)} لمعرفة مستواك.`); }
    else if (accuracy < 0.5) { key = 'far'; text = weak.length ? L(`راجع ${names(weak)}.`, `راجع ${names(weak)}.`) : L('بدا بالدروس.', 'ابدأ بالدروس.'); }
    else if (accuracy < 0.7) { key = 'progress'; text = weak.length ? L(`ركز على ${names(weak)}.`, `ركّز على ${names(weak)}.`) : L('كمل باقي الأنواع.', 'أكمل باقي الأصناف.'); }
    else if (value >= 60 && weak.length <= 3) {
      key = 'close';
      text = weak.length ? L(`راجع ${names(weak)}.`, `راجع ${names(weak)}.`)
        : pending.length ? L(`كمل ${names(pending)}.`, `أكمل ${names(pending)}.`)
        : L(`طلع المعدل ديال الامتحانات لـ${pct(CONFIG.passRatio)}%.`, `ارفع معدل الامتحانات إلى ${pct(CONFIG.passRatio)}%.`);
    } else { key = 'track'; text = weak.length ? L(`راجع ${names(weak)}.`, `راجع ${names(weak)}.`) : L('كمل باقي الأنواع.', 'أكمل باقي الأصناف.'); }

    const needs = [];
    weak.slice(0, 2).forEach((t) => needs.push({ ic: 'target', text: `${t.title} · ${pct(t.mastery)}%`, act: 'practice', id: t.id, btn: L('تدرب', 'تدرّب') }));
    if (examsLow) needs.push({ ic: 'clock', text: L(`معدل الامتحانات ${pct(examAvg)}%`, `معدل الامتحانات ${pct(examAvg)}%`), act: 'tests', btn: L('امتحان', 'امتحان') });
    else if (exams.length < 3) needs.push({ ic: 'clock', text: L('دوز سلسلة بالوقت', 'أكمل سلسلة بالوقت'), act: 'tests', btn: L('امتحان', 'امتحان') });
    if (read < LESSONS.length) needs.push({ ic: 'book', text: L(`الدروس ${read}/${LESSONS.length}`, `الدروس ${read}/${LESSONS.length}`), act: 'lessons', btn: L('قرا', 'اقرأ') });

    return { key, value, label: statusWord(key), text, needs, exams, examAvg, accuracy, seen, stats, weak, good, untested, started, pending, read };
  }

  const level = (xp) => ({ n: Math.floor(xp / CONFIG.xpPerLevel) + 1, progress: (xp % CONFIG.xpPerLevel) / CONFIG.xpPerLevel });

  /* ---------------- Voice: the question is read aloud, like in the exam room ----------------
   * A recorded file (question.audio, made with tools/tts) is played when there is one;
   * otherwise an Arabic voice of the device reads the text. */
  const Voice = {
    ok: 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function',
    voice: null, speaking: false, seq: 0, guard: null, audio: null,
    pick() {
      if (!this.ok) return;
      const vs = speechSynthesis.getVoices();
      this.voice = vs.find((v) => /^ar[-_]MA/i.test(v.lang)) || vs.find((v) => /^ar/i.test(v.lang)) || null;
    },
    available(q = null) { return (q ? !!q.audio : HAS_AUDIO) || (this.ok && !!this.voice); },
    on() { return this.available() && Store.get('voice', true); },
    stop() {
      this.seq++; clearTimeout(this.guard); this.speaking = false;
      if (this.audio) { this.audio.pause(); this.audio = null; }
      if (this.ok) speechSynthesis.cancel();
    },
    say(q, done) {
      this.stop();
      const id = this.seq;
      const end = () => { if (id !== this.seq) return; this.seq++; clearTimeout(this.guard); this.speaking = false; this.audio = null; paintSpeaker(); done?.(); };
      this.speaking = true;
      if (q.audio) {
        const a = new Audio(q.audio);
        this.audio = a;
        a.onended = end; a.onerror = () => { if (id === this.seq) { this.audio = null; this.tts(q, id, end); } };
        a.play().catch(() => a.onerror());
        this.guard = setTimeout(end, 60000);
        return;
      }
      this.tts(q, id, end);
    },
    tts(q, id, end) {
      if (!(this.ok && this.voice)) { end(); return; }
      const text = speechText(q);
      const u = new SpeechSynthesisUtterance(text);
      u.voice = this.voice; u.lang = this.voice.lang; u.rate = 0.95;
      u.onend = end; u.onerror = end;
      clearTimeout(this.guard);
      this.guard = setTimeout(end, Math.min(30000, 4000 + text.length * 110)); // some browsers never send "end"
      speechSynthesis.speak(u);
    },
  };
  if (Voice.ok) {
    Voice.pick();
    speechSynthesis.addEventListener?.('voiceschanged', () => {
      const had = Voice.available();
      Voice.pick();
      if (had !== Voice.available() && ['settings', 'intro'].includes(state.screen)) render();
    });
  }
  const speechText = (q) => `${q.question.replace(/\n/g, '، ').replace(/[\s:.]+$/, '')}. ${q.answers.map((a) => `${a.n}، ${a.text}`).join('. ')}`;

  /* ---------------- Offline: pictures, signs and audio kept on the phone ----------------
   * sw.js saves every file of assets/ the first time it is used. "Download" saves them all at once. */
  const MEDIA_CACHE = 'permis-media-v1';
  const canCache = 'caches' in window && location.protocol.startsWith('http');
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  const allMedia = () => [...new Set([...QBANK.map((q) => q.image), ...QBANK.map((q) => q.audio), ...SIGNS.signs.map((s) => s.img)].filter(Boolean))];
  const Offline = { busy: false, done: 0, total: 0 };
  async function cacheFiles(urls, onStep) {
    if (!canCache) return;
    const c = await caches.open(MEDIA_CACHE);
    let i = 0;
    const worker = async () => {
      while (i < urls.length) {
        const u = urls[i++];
        try { if (!(await c.match(u))) { const r = await fetch(u); if (r.ok) await c.put(u, r); } } catch { /* offline: try later */ }
        onStep?.();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }
  async function cachedCount() {
    if (!canCache) return 0;
    const keys = await (await caches.open(MEDIA_CACHE)).keys();
    const want = new Set(allMedia().map((u) => new URL(u, location.href).href));
    return keys.filter((k) => want.has(k.url)).length;
  }
  async function downloadAll() {
    if (Offline.busy) return;
    Offline.busy = true; Offline.done = 0;
    const urls = allMedia(); Offline.total = urls.length;
    const paint = () => { const el = document.getElementById('dl-value'); if (el) el.textContent = `${pct(Offline.done / Offline.total)}%`; };
    await cacheFiles(urls, () => { Offline.done++; if (Offline.done % 10 === 0) paint(); });
    Offline.busy = false;
    if (state.screen === 'settings') render();
  }
  // signs are small and used everywhere: keep them from the start; a series' pictures are fetched when it is opened
  if (canCache) setTimeout(() => cacheFiles(SIGNS.signs.map((s) => s.img).filter(Boolean)), 3000);

  /* ---------------- Motion ----------------
   * forward : the new page comes in lightly from the left (right-to-left layout: the next page is on the left)
   * back    : the page goes back to the left and the one before comes from the right
   * step/step-back : same screen, next question/lesson/sign: only the content moves, the bars stay
   */
  const phone = app.parentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fullMotion = () => Store.get('motion', null) ?? !reducedMotion.matches;
  const canAnimate = () => typeof app.animate === 'function' && !document.hidden;
  const applyMotion = () => { document.documentElement.dataset.motion = fullMotion() ? 'full' : 'soft'; };
  applyMotion();
  reducedMotion.addEventListener?.('change', applyMotion);
  const EASE = 'cubic-bezier(.32, .72, 0, 1)';
  const POP = 'cubic-bezier(.34, 1.4, .64, 1)';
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
    const top = phone.getBoundingClientRect().top;
    const y = Math.max(0, top, oldTop);
    layer.style.top = (y - top) + 'px';
    layer.style.height = (window.innerHeight - y) + 'px';
    phone.append(layer);
    layer.scrollTop = y - oldTop;
    leaving = layer;
    const shown = { transform: 'none', opacity: 1 };
    const at = (x) => ({ transform: `translate3d(${x}%, 0, 0)`, opacity: 0 });
    let out;
    if (!fullMotion()) {
      app.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      out = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' });
    } else {
      // pages are see-through (the waves stay behind): the old one is gone before the new one shows
      const from = dir === 'forward' ? -12 : 8, to = dir === 'forward' ? 8 : -12;
      app.animate([at(from), { opacity: 0, offset: 0.22 }, shown], { duration: 480, easing: EASE });
      out = layer.animate([shown, at(to)], { duration: 200, easing: 'ease-in', fill: 'forwards' });
    }
    const done = () => { layer.remove(); if (leaving === layer) leaving = null; };
    out.onfinish = done;
    setTimeout(done, 700); // a page in the background may never finish its animations
  }

  function stepContent(dir, oldProgress) {
    const x = !fullMotion() ? 0 : dir === 'step' ? -40 : 40;
    [...app.children].filter((el) => !el.matches('.nav, .bottom-bar')).forEach((el) => {
      el.animate([{ transform: `translate3d(${x}px, 0, 0)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, easing: EASE });
    });
    const bar = app.querySelector('.progress > i');
    if (bar && oldProgress && fullMotion()) bar.animate([{ width: oldProgress }, { width: bar.style.width }], { duration: 400, easing: EASE });
  }

  // The bar gets its background once the page moves under it; the small title shows once the large one is gone.
  function onScroll() {
    const n = app.querySelector('.nav');
    if (!n) return;
    const y = window.scrollY;
    n.classList.toggle('is-scrolled', y > 2);
    n.classList.toggle('show-title', y > 40);
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------------- Navigation (screen stack synced with browser history) ---------------- */
  const welcome = () => ({ screen: 'welcome', step: 0, draft: { avatar: AVATARS[0].id } });
  let state = activeProfile() ? { screen: 'home' } : welcome();
  let stack = [];
  let goingHome = false;
  let timerId = null;
  let spokenKey = null;
  history.scrollRestoration = 'manual';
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
    if (!stack.length) { state = activeProfile() ? { screen: 'home' } : welcome(); render('back'); return; }
    goingHome = true;
    history.go(-stack.length);
  }
  function resetTo(next) { stopTimer(); stack = []; history.replaceState({ d: 0 }, ''); state = next; render('forward'); }
  const quitText = () => L('بغيتي تخرج من السلسلة؟', 'هل تريد الخروج من السلسلة؟');
  window.addEventListener('popstate', (e) => {
    stopTimer();
    const motion = e.hasUAVisualTransition ? 'none' : 'back'; // the phone's own swipe-back already animated it
    if (goingHome) { goingHome = false; stack = []; state = activeProfile() ? { screen: 'home' } : welcome(); render(motion); return; }
    if (!stack.length) { render(); return; }
    if (state.screen === 'quiz' && !state.leaving && !confirm(quitText())) {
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
    spokenKey = null;
    go({
      screen: 'quiz', source, title, mode, questions,
      index: 0,
      selection: [],
      answers: {},        // uid -> { chosen:[], ok:bool, timedOut:bool }
      revealed: false,    // training: feedback visible
      waiting: false,     // exam: the timer waits until the question has been read
      timeLeft: CONFIG.secondsPerQuestion,
    }, replace);
  }

  function startSeries(seriesId, mode, replace = false) {
    const s = getSeries(seriesId);
    let qs = s.qs.slice();
    if (Store.get('shuffle', false)) qs = shuffle(qs);
    launchQuiz(qs, mode, { type: 'series', seriesId }, seriesTitle(s), replace);
  }

  function startCategory(id, mode, replace = false) {
    const t = getTopic(id);
    const qs = shuffle(QBANK.filter((q) => q.topic === id)).slice(0, CONFIG.examSize);
    launchQuiz(qs, mode, { type: 'category', id }, t.title, replace);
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
      if (m == null) p = 0.55 + (1 - tm[c.topic]) * 0.2;
      else p = (1 - m) * 0.7 + (h.at(-1) === 0 ? 0.5 : 0) + (1 - tm[c.topic]) * 0.3;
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
    launchQuiz(qs, 'train', { type: 'topic', id }, t.title, replace);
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
  const quizKey = () => (state.screen === 'quiz' ? `${state.index}:${currentQ().uid}` : null);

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
    if (state.mode === 'train') { Voice.stop(); state.revealed = true; render('reveal'); }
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
    Voice.stop();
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

  // Reads the new question, then starts the clock (exam). A question is read once; the speaker button reads it again.
  function readQuestion() {
    const key = quizKey();
    if (key !== spokenKey) Voice.stop();
    if (!key) { spokenKey = null; return; }
    if (state.revealed || key === spokenKey) return;
    spokenKey = key;
    state.waiting = false;
    if (!Voice.on() || !Voice.available(currentQ())) return;
    state.waiting = state.mode === 'exam';
    Voice.say(currentQ(), () => {
      if (quizKey() !== key || !state.waiting) return;
      state.waiting = false;
      startTimer();
    });
    paintSpeaker();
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
    addHistory({ kind: 'signs', mode: 'quiz', title: L('امتحان العلامات', 'امتحان الإشارات'), score, total: state.items.length });
    go({ ...state, screen: 'signs-result', score, total: state.items.length }, true);
  }

  /* ---------------- Render ---------------- */
  const VIEWS = {
    welcome: viewWelcome,
    home: viewHome,
    hub: viewHub,
    tests: viewTests,
    'sign-series': viewSignSeries,
    intro: viewIntro,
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
    rules: viewRules,
    'rule-deck': viewRuleDeck,
    'drive-play': viewDrivePlay,
    profiles: viewProfiles,
  };

  // kind: 'forward' | 'back' | 'step' | 'step-back' | 'none' (new page, no motion) | 'reveal' | undefined (refresh in place)
  let game = null;
  function render(kind, scrollY = 0) {
    stopTimer();
    game?.destroy(); game = null;
    if (!activeProfile() && state.screen !== 'welcome') state = welcome();
    const html = (VIEWS[state.screen] || viewHome)();
    const slide = (kind === 'forward' || kind === 'back') && app.hasChildNodes() && canAnimate();
    const step = (kind === 'step' || kind === 'step-back') && canAnimate();
    const oldProgress = step && app.querySelector('.progress > i')?.style.width;
    const old = slide ? detachPage() : null;
    app.innerHTML = html;
    app.classList.toggle('fill-in', kind === 'forward');
    readQuestion();
    if (state.screen === 'quiz' && state.mode === 'exam' && !state.revealed && !state.waiting) startTimer();
    else paintTimer();
    if (kind && kind !== 'reveal') window.scrollTo(0, scrollY);
    onScroll();
    if (slide) slidePages(old, kind);
    if (step) stepContent(kind, oldProgress);
    if (kind === 'reveal') app.querySelector('.feedback')?.scrollIntoView({ block: 'nearest', behavior: fullMotion() ? 'smooth' : 'auto' });
    if (state.screen === 'settings') paintOffline();
    if (state.screen === 'drive-play') mountGame();
  }

  /* ---------------- Small components ---------------- */
  function ring(value, { size = 'md', cls = '', label = null } = {}) {
    const C = 2 * Math.PI * 42;
    return `
      <div class="ring ring-${size} ${cls}" role="img" aria-label="${value}%">
        <svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="42"/>
          <circle class="bar" cx="50" cy="50" r="42" style="--len:${C.toFixed(1)}" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - value / 100)).toFixed(1)}"/></svg>
        <b>${label ?? `${value}<small>%</small>`}</b>
      </div>`;
  }
  const statusPill = (r) => `<span class="pill s-${r.key}">${r.label}</span>`;
  const meter = (value, lvl) => `<span class="meter lvl-${lvl}"><i style="width:${value ? Math.max(2, value) : 0}%"></i></span>`;

  function topicRow(t) {
    const m = t.mastery;
    const val = t.level === 'none' ? '' : `<span class="val lvl-${t.level}">${m == null || t.level === 'start' ? levelWord(t.level) : `${pct(m)}%`}</span>`;
    return `
      <button class="row topic-row" data-act="practice" data-id="${esc(t.id)}">
        <span class="top"><b>${esc(t.title)}</b>${val}</span>
        ${t.level === 'none' ? '' : meter(m == null ? null : pct(m), t.level)}
        <small>${t.seen}/${t.total}</small>
      </button>`;
  }
  const LEVEL_ORDER = ['weak', 'mid', 'start', 'none', 'good', 'top'];
  const byNeed = (a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || (a.mastery ?? 0) - (b.mastery ?? 0);

  function seriesGrid(list) {
    return `<div class="series-grid">${list.map((s) => {
      const ex = P.get(`stats.${s.id}.exam`, null);
      const tr = P.get(`stats.${s.id}.train`, null);
      const n = s.qs.length;
      const st = ex?.best == null ? '' : ex.best >= Math.round(n * CONFIG.passRatio) ? 'passed' : 'failed';
      const shown = ex?.best ?? tr?.best ?? null;
      return `<button class="s-tile ${st} ${!st && tr?.attempts ? 'trained' : ''}" data-act="open-series" data-id="${esc(s.id)}"
        aria-label="${esc(seriesTitle(s))}"><b>${s.num}</b><small>${shown != null ? `${shown}/${n}` : '&nbsp;'}</small></button>`;
    }).join('')}</div>
    <div class="legend"><span><i style="--c:var(--green)"></i>${L('نجحتي', 'ناجح')}</span><span><i style="--c:var(--red)"></i>${L('ما نجحتيش', 'راسب')}</span><span><i class="dot" style="--c:var(--tint)"></i>${L('تدريب', 'تدريب')}</span></div>`;
  }

  function nextSeries() {
    const need = (s) => Math.round(s.qs.length * CONFIG.passRatio);
    return SERIES.find((s) => (P.get(`stats.${s.id}.exam`, null)?.best ?? -1) < need(s)) || SERIES[0];
  }

  /* ---------------- Onboarding (first launch) ---------------- */
  function viewWelcome() {
    const d = state.draft;
    if (state.step === 0) {
      return `
        <section class="onb">
          <div class="onb-lang">${langSeg()}</div>
          <div class="onb-hero">
            <span class="app-icon">${getSign('yield')?.svg || ''}</span>
            <h1>Permis B</h1>
            <p>${L('تعلم الكود وجوز البيرمي', 'تعلّم قانون السير واجتز امتحان الرخصة')}</p>
          </div>
          <div class="features">
            <div class="feature"><span class="f-ico" style="--c:var(--tint)">${icon('tests', 24, 2)}</span><div><b>${QBANK.length} ${L('سؤال', 'سؤال')} · ${SERIES.length} ${L('سلسلة', 'سلسلة')}</b><span>${L('40 سؤال، بالوقت والصوت', '40 سؤالًا، بالوقت والصوت')}</span></div></div>
            <div class="feature"><span class="f-ico" style="--c:var(--gold)">${icon('chart', 24, 2)}</span><div><b>${L('النيفو ديالك', 'مستواك')}</b><span>${L('نقاط القوة ونقاط الضعف', 'نقاط القوة والضعف')}</span></div></div>
            <div class="feature"><span class="f-ico" style="--c:var(--terracotta)">${icon('phone', 24, 2)}</span><div><b>${L('بلا انترنيت', 'بدون إنترنت')}</b><span>${L('كلشي كيبقى فالتليفون', 'كل شيء يبقى على هاتفك')}</span></div></div>
          </div>
          <div class="onb-foot">
            <button class="btn btn-filled btn-block" data-act="welcome-next">${L('متابعة', 'متابعة')}</button>
          </div>
        </section>`;
    }
    return `
      ${nav('')}
      <section class="onb" style="padding-top:8px">
        <div class="onb-hero">
          <div class="monogram-preview"><span class="avatar xl" id="avPreview" style="--c:${getAvatar(d.avatar).c}">${monogram(d.name || '؟')}</span></div>
          <h1>${L('شنو سميتك؟', 'ما اسمك؟')}</h1>
        </div>
        ${nameAndColor(d)}
        <div class="onb-foot">
          <button class="btn btn-filled btn-block" data-act="save-profile">${L('ابدا', 'ابدأ')}</button>
        </div>
      </section>`;
  }

  function nameAndColor(d) {
    return `
      <div class="group"><input id="pName" class="field-input" type="text" maxlength="20" autocomplete="off" enterkeyhint="done" placeholder="${L('السمية', 'الاسم')}" aria-label="${L('السمية', 'الاسم')}" value="${esc(d.name || '')}"></div>
      <p class="field-error" id="pErr" hidden>${L('كتب السمية ديالك', 'اكتب اسمك')}</p>
      <h2 class="section-header" style="margin-top:22px">${L('اللون', 'اللون')}</h2>
      <div class="group color-grid" role="radiogroup" aria-label="${L('اللون', 'اللون')}">
        ${AVATARS.map((x) => `<button class="color-opt" role="radio" style="--c:${x.c}" data-act="pick-color" data-id="${x.id}" aria-checked="${x.id === d.avatar}" aria-label="${x.id}"></button>`).join('')}
      </div>`;
  }

  /* ---------------- Home ---------------- */
  // The three doors of the app. Each one opens a page of big colored cards.
  const HUB_COLORS = { exams: '#0e6b4a', learn: '#c98a12', drive: '#3e5ba8', me: '#cf6a43' };
  function hubs() {
    const r = readiness();
    const m = mistakeQuestions();
    const mistakes = m.questions.length + m.signs.length;
    const signsBest = P.get('signs.best', null);
    return {
      exams: {
        title: L('الامتحانات', 'الامتحانات'), ic: 'tests', sub: `${SERIES.length + SIGN_SERIES.length} ${L('سلسلة', 'سلسلة')}`,
        cards: [
          { act: 'tests', ic: 'tests', c: '#0e6b4a', title: L('السلاسل', 'السلاسل'), value: SERIES.length, wide: true },
          { act: 'sign-series', ic: 'sign', c: '#1b8a8f', title: L('سلاسل العلامات', 'سلاسل الإشارات'), value: SIGN_SERIES.length },
          { act: 'custom', ic: 'target', c: '#cf6a43', title: L('امتحان على قدك', 'امتحان على مقاسك'), value: r.weak.length || '' },
        ],
      },
      learn: {
        title: L('التعلم', 'التعلّم'), ic: 'book', sub: `${r.read}/${LESSONS.length} ${L('دروس', 'دروس')}`,
        cards: [
          { act: 'rules', ic: 'bulb', c: '#c98a12', title: L('القواعد الذهبية', 'القواعد الذهبية'), value: RULES.reduce((n, d) => n + d.cards.length, 0), wide: true },
          { act: 'lessons', ic: 'book', c: '#0e6b4a', title: L('الدروس', 'الدروس'), value: `${r.read}/${LESSONS.length}` },
          { act: 'signs', ic: 'sign', c: '#d94449', title: L('علامات المرور', 'إشارات المرور'), value: SIGNS.signs.length },
          { act: 'signs-quiz', ic: 'bolt', c: '#8e5bd0', title: L('امتحان سريع', 'اختبار سريع'), value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : '', wide: true },
        ],
      },
      drive: {
        title: L('السوق', 'القيادة'), ic: 'car', sub: `${driveStars()}/${DRIVE_LEVELS().length * 3} ★`,
        cards: DRIVE_LEVELS().map((lv, i) => ({ act: 'drive', id: lv.id, ic: lv.ic, c: lv.c, title: lv.title, value: '★'.repeat(P.get('drive.best', {})[lv.id] || 0) || '', wide: i === 0 })),
      },
      me: {
        title: L('ديالي', 'حسابي'), ic: 'user', sub: mistakes ? `${mistakes} ${L('غلط', 'خطأ')}` : r.label,
        cards: [
          { act: 'profile', ic: 'chart', c: '#cf6a43', title: L('التحليل ديالي', 'تحليلي'), value: `${r.value}%`, wide: true },
          { act: 'mistakes', ic: 'redo', c: '#3e5ba8', title: L('أخطائي', 'أخطائي'), value: mistakes || '' },
          { act: 'profiles', ic: 'users', c: '#1b8a8f', title: L('الملفات', 'الملفات'), value: profiles().length },
        ],
      },
    };
  }

  function viewHome() {
    const me = activeProfile();
    const r = readiness();
    const nx = nextSeries();
    const nxBest = P.get(`stats.${nx.id}.exam`, null)?.best;
    const date = new Date().toLocaleDateString('ar-MA', { weekday: 'long', day: 'numeric', month: 'long' });
    const H = hubs();

    return `
      ${nav(L('الرئيسية', 'الرئيسية'), {
        collapsible: true, back: false,
        start: `<button class="nav-icon" data-act="profile" aria-label="${L('الملف ديالي', 'ملفي')}">${avatarEl(me, 'sm')}</button>`,
        end: `<button class="nav-icon" data-act="settings" aria-label="${L('الإعدادات', 'الإعدادات')}">${icon('gear', 24, 1.8)}</button>`,
      })}
      <section class="page">
        <div>
          <p class="eyebrow">${esc(date)}</p>
          ${largeTitle(L(`مرحبا، ${esc(me.name)}`, `مرحبًا، ${esc(me.name)}`))}
        </div>

        <nav class="hub-tiles">
          ${Object.entries(H).map(([id, h]) => `
            <button class="hub-tile" style="--c:${HUB_COLORS[id]}" data-act="hub" data-id="${id}">
              <span class="hub-ico">${icon(h.ic, 26, 2)}</span>
              <b>${h.title}</b>
              <small>${esc(h.sub)}</small>
            </button>`).join('')}
        </nav>

        <div class="card next-card hero-card">
          <div class="next-top">
            <span class="intro-badge sm">${nx.num}</span>
            <div class="grow"><span class="t">${L('السلسلة الجاية', 'السلسلة التالية')}</span><h2>${esc(seriesTitle(nx))}</h2></div>
          </div>
          <div class="chips">${chip('list', `${CONFIG.examSize}`)}${chip('clock', `${CONFIG.secondsPerQuestion} ${L('ث', 'ث')}`)}${chip('flag', `${Math.round(CONFIG.examSize * CONFIG.passRatio)}/${CONFIG.examSize}`)}${nxBest != null ? chip('trophy', `${nxBest}/${nx.qs.length}`) : ''}</div>
          <button class="btn btn-gold btn-block" data-act="open-series" data-id="${esc(nx.id)}">${icon('play', 18, 2.2)} ${nxBest != null ? L('عاود', 'أعد') : L('ابدا', 'ابدأ')}</button>
        </div>

        ${ruleOfDay()}

        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow">
            <span class="ready-top"><b>${L('الجاهزية', 'الجاهزية')}</b>${statusPill(r)}</span>
            <p>${esc(r.text)}</p>
          </span>
          <span class="chev">${icon('fwd', 18, 2.4)}</span>
        </button>
      </section>`;
  }

  // A door: big colored cards, the first one across the whole width.
  function viewHub() {
    const h = hubs()[state.id];
    return `
      ${nav(h.title, { collapsible: true })}
      <section class="page">
        ${largeTitle(h.title)}
        <div class="hub-grid">
          ${h.cards.map((c) => `
            <button class="hub-card ${c.wide ? 'wide' : ''}" style="--c:${c.c}" data-act="${c.act}" ${c.id ? `data-id="${c.id}"` : ''}>
              <span class="hub-ico">${icon(c.ic, 24, 2)}</span>
              <span class="hub-bg" aria-hidden="true">${icon(c.ic, 120, 1.4)}</span>
              <b>${c.title}</b>
              ${c.value !== '' && c.value != null ? `<span class="hub-val"><bdi>${c.value}</bdi></span>` : ''}
            </button>`).join('')}
        </div>
      </section>`;
  }

  /* ---------------- Golden rules: one short rule per card, swipe like the review ---------------- */
  const deckFor = (topic) => RULES.find((d) => d.topics.includes(topic) || (topic?.startsWith('sign:') && d.id === 'signs'));
  const signsRow = (ids) => (ids?.length ? `<div class="rule-signs">${ids.map(getSign).filter(Boolean).map((s) => `<span class="sign-svg">${s.svg}</span>`).join('')}</div>` : '');

  function ruleOfDay() {
    const all = RULES.flatMap((d) => d.cards.map((c, i) => ({ d, c, i })));
    if (!all.length) return '';
    const { d, c, i } = all[Math.floor(Date.now() / 864e5) % all.length];
    return `
      <button class="card rule-today" style="--c:${d.color}" data-act="rule-deck" data-id="${d.id}" data-pos="${i}">
        <span class="hub-ico">${icon('bulb', 22, 2)}</span>
        <span class="grow"><small>${L('قاعدة اليوم', 'قاعدة اليوم')} · ${esc(d.title)}</small><b>${esc(c.title)}</b><span>${esc(c.rule)}</span></span>
      </button>`;
  }

  function viewRules() {
    return `
      ${nav(L('القواعد الذهبية', 'القواعد الذهبية'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('القواعد الذهبية', 'القواعد الذهبية'))}
        <div class="hub-grid">
          ${RULES.map((d, i) => `
            <button class="hub-card ${i === 0 ? 'wide' : ''}" style="--c:${d.color}" data-act="rule-deck" data-id="${d.id}">
              <span class="hub-ico">${icon(d.icon, 24, 2)}</span>
              <span class="hub-bg" aria-hidden="true">${icon(d.icon, 120, 1.4)}</span>
              <b>${esc(d.title)}</b>
              <span class="hub-val"><bdi>${d.cards.length}</bdi></span>
            </button>`).join('')}
        </div>
      </section>`;
  }

  function viewRuleDeck() {
    const d = RULES.find((x) => x.id === state.id);
    const { list, pos } = state;
    const c = d.cards[list[pos]];
    return `
      ${nav(esc(d.title), { cls: 'solid' })}
      <section class="page">
        <div class="deck rule-card" id="deck" style="--c:${d.color}">
          <div class="rule-top"><span class="hub-ico">${icon(d.icon, 20, 2)}</span><span class="rule-n"><bdi>${pos + 1} / ${list.length}</bdi></span></div>
          ${c.big ? `<div class="rule-big"><b><bdi>${esc(c.big)}</bdi></b><small>${esc(c.unit || '')}</small></div>` : ''}
          ${signsRow(c.signs)}
          <h2>${esc(c.title)}</h2>
          <p class="rule-text">${esc(c.rule)}</p>
          ${c.trick ? `<div class="rule-trick">${icon('bulb', 20, 2)}<span><b>${L('حيلة', 'طريقة للحفظ')}</b>${esc(c.trick)}</span></div>` : ''}
        </div>
      </section>
      <div class="bottom-bar">
        <div class="pager">
          <button class="round-btn" data-act="review-step" data-d="-1" aria-label="${L('اللي قبل', 'السابق')}" ${pos === 0 ? 'disabled' : ''}>${icon('back', 22, 2.4)}</button>
          <div class="dots">${list.map((_, k) => `<i class="${k === pos ? 'on' : ''}"></i>`).join('')}</div>
          <button class="round-btn" data-act="review-step" data-d="1" aria-label="${L('اللي من بعد', 'التالي')}" ${pos === list.length - 1 ? 'disabled' : ''}>${icon('fwd', 22, 2.4)}</button>
        </div>
      </div>`;
  }

  /* ---------------- السوق: small games for the practical test (js/drive.js) ---------------- */
  const DRIVE_LEVELS = () => [
    { id: 'creneau', ic: 'car', c: '#3e5ba8', title: L('الكرينو', 'الركن الموازي'), goal: L('دخل باللور بين جوج طوموبيلات.', 'ادخل إلى الخلف بين سيارتين.') },
    { id: 'bay', ic: 'flag', c: '#1b8a8f', title: L('البلاصة باللور', 'الركن العمودي'), goal: L('دخل باللور للبلاصة الخاوية.', 'ادخل إلى الخلف في المكان الفارغ.') },
    { id: 'hill', ic: 'motion', c: '#cf6a43', title: L('الطلعة', 'الانطلاق في العقبة'), goal: L('طلع بلا ما تطفا ولا ترجع اللور.', 'اصعد دون أن يتوقف المحرك أو ترجع إلى الخلف.') },
  ];
  const driveStars = () => Object.values(P.get('drive.best', {})).reduce((a, b) => a + b, 0);

  function viewDrivePlay() {
    const lv = DRIVE_LEVELS().find((x) => x.id === state.id);
    return `
      ${nav(esc(lv.title), { cls: 'solid' })}
      <section class="page drive-page">
        <p class="drive-goal">${icon('flag', 16, 2.4)} ${esc(lv.goal)}</p>
        <div class="game" id="game"></div>
      </section>`;
  }

  function mountGame() {
    const el = document.getElementById('game');
    if (!el || !window.DriveGame) return;
    const levels = DRIVE_LEVELS();
    const i = levels.findIndex((x) => x.id === state.id);
    game = window.DriveGame.mount(el, state.id, {
      L,
      icon,
      onWin(stars) {
        const best = P.get('drive.best', {});
        if ((best[state.id] || 0) < stars) { best[state.id] = stars; P.set('drive.best', best); }
      },
      next: levels[i + 1] ? () => go({ screen: 'drive-play', id: levels[i + 1].id }, true) : null,
    });
  }

  /* ---------------- Profile: create / edit ---------------- */
  function viewProfileForm() {
    const d = state.draft;
    return `
      ${nav(d.id ? L('تعديل الملف', 'تعديل الملف') : L('ملف جديد', 'ملف جديد'), { end: `<button class="nav-back" data-act="save-profile" style="font-weight:600">${L('حفظ', 'حفظ')}</button>` })}
      <section class="page">
        <div class="monogram-preview"><span class="avatar xl" id="avPreview" style="--c:${getAvatar(d.avatar).c}">${monogram(d.name || '؟')}</span></div>
        <div>${nameAndColor(d)}</div>
      </section>`;
  }

  function saveProfileFromForm() {
    const input = document.getElementById('pName');
    const name = input.value.trim();
    if (!name) { document.getElementById('pErr').hidden = false; input.focus(); return; }
    const editing = state.draft.id;
    saveProfile({ id: editing, name, avatar: state.draft.avatar });
    if (editing) back();
    else resetTo({ screen: 'home' });
  }

  /* ---------------- Profile: switcher ---------------- */
  function viewProfiles() {
    const active = Store.get('active', null);
    const rows = profiles().map((p) => {
      const xp = Store.get(`p.${p.id}.xp`, 0);
      return row({
        act: 'switch-profile', id: p.id, lead: avatarEl(p, 'md'), title: esc(p.name), sub: `${L('المستوى', 'المستوى')} ${level(xp).n} · ${xp}`,
        chev: p.id !== active, tail: p.id === active ? `<span style="color:var(--tint);display:flex">${icon('check', 20, 2.6)}</span>` : '',
      });
    }).join('');
    return `
      ${nav(L('الملفات', 'الملفات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('الملفات', 'الملفات'))}
        ${group(rows + row({ act: 'new-profile', title: `<span style="color:var(--tint)">${L('ملف جديد', 'ملف جديد')}</span>`, lead: `<span class="avatar md" style="--c:var(--fill);color:var(--tint)">${icon('plus', 20, 2.4)}</span>`, chev: false }))}
      </section>`;
  }

  /* ---------------- Profile: analysis ---------------- */
  function viewProfile() {
    const me = activeProfile();
    const xp = P.get('xp', 0);
    const lv = level(xp);
    const r = readiness();
    const answered = P.get('answered', 0);
    const correct = P.get('correct', 0);
    const passed = r.exams.filter((h) => h.score / h.total >= CONFIG.passRatio).length;
    const recent = r.exams.slice(-10);

    const chart = recent.length ? `
      <div class="hist" role="list">
        <span class="hist-line" style="bottom:${pct(CONFIG.passRatio)}%"><i>${pct(CONFIG.passRatio)}%</i></span>
        ${recent.map((h, i) => {
          const v = pct(h.score / h.total);
          const ok = v >= pct(CONFIG.passRatio);
          const label = i === recent.length - 1 ? `<span class="hval">${v}%</span>` : '';
          return `<button class="hbar ${ok ? 'ok' : 'bad'}" role="listitem" style="--h:${Math.max(4, v)}%" data-tip="${fmtDate(h.at)} · ${h.score}/${h.total}" aria-label="${fmtDate(h.at)}: ${h.score}/${h.total}">${label}<i></i></button>`;
        }).join('')}
      </div>` : `<div class="empty-mini">${icon('chart', 28, 1.8)}<span>${L('مازال ما دوزتي حتى سلسلة بالوقت', 'لم تجتز أي سلسلة بالوقت بعد')}</span></div>`;

    const list = (items) => group(items.map(topicRow).join(''));
    const strong = r.good.slice().sort((a, b) => b.mastery - a.mastery);
    const weak = r.weak;
    const head = (ic, c, t, n) => `<span class="sh">${`<span class="sh-ico" style="--c:${c}">${icon(ic, 14, 2.6)}</span>`}${t}${n != null ? ` <em>${n}</em>` : ''}</span>`;

    return `
      ${nav(esc(me.name), { collapsible: true, end: `<button class="nav-back" data-act="edit-profile">${L('تعديل', 'تعديل')}</button>` })}
      <section class="page">
        <div class="profile-head">
          ${avatarEl(me, 'xl')}
          <h1>${esc(me.name)}</h1>
          <div class="chips center">${chip('star', `${L('المستوى', 'المستوى')} ${lv.n}`)}${chip('bolt', `${xp}`)}${chip('flame', `${streak()} ${L('يوم', 'يوم')}`)}</div>
        </div>

        <div class="card s-${r.key}">
          <div class="readiness">
            ${ring(r.value, { size: 'lg' })}
            <div class="grow">
              <span class="t">${L('الجاهزية للامتحان', 'الجاهزية للامتحان')}</span>
              ${statusPill(r)}
              <p>${esc(r.text)}</p>
            </div>
          </div>
          <div class="tally" role="list">
            ${[['lvl-top', L('مزيان', 'جيد'), r.good.length], ['lvl-mid', L('متوسط', 'متوسط'), weak.filter((t) => t.level === 'mid').length],
              ['lvl-weak', L('ضعيف', 'ضعيف'), weak.filter((t) => t.level === 'weak').length], ['lvl-none', L('ما تيستيتيش', 'لم تختبر'), r.pending.length]]
              .map(([c, w, n]) => `<span role="listitem" class="${c}${n ? '' : ' zero'}"><b>${n}</b>${w}</span>`).join('')}
          </div>
        </div>

        ${r.needs.length ? section(L('دابا', 'الآن'), group(r.needs.slice(0, 3).map((n) => row({
          ic: n.ic, color: 'var(--tint)', title: `<span style="font-size:15px">${esc(n.text)}</span>`,
          tail: `<button class="btn btn-tinted btn-sm" data-act="${n.act}" ${n.id ? `data-id="${esc(n.id)}"` : ''}>${n.btn}</button>`, chev: false,
        })).join(''), 'icons')) : ''}

        ${section(head('check', 'var(--green)', L('نقاط القوة', 'نقاط القوة'), strong.length), strong.length ? list(strong) : `<p class="note">${L('مازال بكري باش نحكمو', 'ما زال الوقت مبكرًا للحكم')}</p>`)}
        ${section(head('close', 'var(--red)', L('نقاط الضعف', 'نقاط الضعف'), weak.length), weak.length ? list(weak) : `<p class="note">${r.seen ? L('ما كاين حتى نوع ضعيف', 'لا يوجد صنف ضعيف') : L('جاوب على شي أسئلة', 'أجب عن بعض الأسئلة')}</p>`)}
        ${r.started.length ? section(head('clock', 'var(--gold)', L('عاد بديتي', 'بدأت للتو'), r.started.length), list(r.started.slice().sort(byNeed))) : ''}
        ${r.untested.length ? section(head('info', 'var(--gray)', L('مازال ما تيستيتي راسك فيهم', 'لم تختبر نفسك فيها بعد'), r.untested.length), list(r.untested),
          L('هادو ماشي نقاط ضعف.', 'هذه ليست نقاط ضعف.')) : ''}

        ${section(head('chart', 'var(--teal)', L('الامتحانات بالوقت', 'الامتحانات بالوقت')), `<div class="card">${chart}</div>`)}

        <div class="kpis">
          <div class="kpi">${icon('clock', 18, 2)}<b>${r.exams.length}</b><span>${L('امتحانات', 'امتحانات')}</span></div>
          <div class="kpi green">${icon('trophy', 18, 2)}<b>${passed}</b><span>${L('نجحتي', 'نجحت')}</span></div>
          <div class="kpi">${icon('target', 18, 2)}<b>${answered ? pct(correct / answered) + '%' : '-'}</b><span>${L('صحيح', 'صحيح')}</span></div>
        </div>

        ${group(`
          ${row({ act: 'custom', ic: 'target', color: 'var(--terracotta)', title: L('امتحان على قدك', 'امتحان على مقاسك') })}
          ${row({ act: 'profiles', ic: 'users', color: 'var(--indigo)', title: L('بدل الملف', 'تغيير الملف') })}
          ${row({ act: 'delete-profile', ic: 'trash', color: 'var(--red)', title: `<span class="text-red">${L('مسح الملف', 'حذف الملف')}</span>`, chev: false })}
        `, 'icons')}
      </section>`;
  }

  /* ---------------- Tests (series grid) ---------------- */
  function viewTests() {
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const cats = EXAM_TOPICS.map((c) => {
      const t = stats[c.id];
      if (!t) return '';
      return row({ act: 'category', id: c.id, title: esc(c.title), value: t.mastery == null || t.level === 'none' ? t.total : `<span class="val lvl-${t.level}">${pct(t.mastery)}%</span>` });
    }).join('');
    return `
      ${nav(L('السلاسل', 'السلاسل'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('السلاسل', 'السلاسل'))}
        <div class="chips">${chip('list', `${CONFIG.examSize} ${L('سؤال', 'سؤالًا')}`)}${chip('flag', `${Math.round(CONFIG.examSize * CONFIG.passRatio)}/${CONFIG.examSize} ${L('باش تنجح', 'للنجاح')}`)}${chip('clock', `${CONFIG.secondsPerQuestion} ${L('ث', 'ث')}`)}</div>
        ${section('', seriesGrid(SERIES))}
        ${group(`
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--gold)', title: L('سلاسل العلامات', 'سلاسل الإشارات'), value: SIGN_SERIES.length })}
          ${row({ act: 'custom', ic: 'target', color: 'var(--terracotta)', title: L('امتحان على قدك', 'امتحان على مقاسك') })}
        `, 'icons')}
        ${section(L('حسب النوع', 'حسب الصنف'), group(cats))}
      </section>`;
  }

  function viewSignSeries() {
    const signsBest = P.get('signs.best', null);
    return `
      ${nav(L('سلاسل العلامات', 'سلاسل الإشارات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('سلاسل العلامات', 'سلاسل الإشارات'))}
        <div class="chips">${chip('sign', L('العلامات والوضعيات', 'الإشارات والوضعيات'))}${chip('photo', L('بالصور', 'بالصور'))}${chip('list', `${CONFIG.examSize}`)}</div>
        ${section('', seriesGrid(SIGN_SERIES))}
        ${group(row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: L('امتحان العلامات السريع', 'اختبار الإشارات السريع'), value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : null }), 'icons')}
      </section>`;
  }

  /* ---------------- Intro: confirm before a series starts ---------------- */
  function introInfo() {
    if (state.kind === 'series') {
      const s = getSeries(state.id);
      const ex = P.get(`stats.${s.id}.exam`, null);
      return {
        title: seriesTitle(s), badge: `<span class="intro-badge" style="--c:${s.kind === 'signs' ? 'var(--gold)' : 'var(--tint)'}">${s.num}</span>`,
        tags: s.kind === 'signs' ? [chip('sign', L('العلامات والوضعيات', 'الإشارات والوضعيات'))] : [chip('list', `${new Set(s.qs.map((q) => q.topic)).size} ${L('أنواع', 'أصناف')}`)],
        n: s.qs.length, best: ex?.best, images: s.qs.map((q) => q.image).filter(Boolean),
      };
    }
    if (state.kind === 'category') {
      const t = getTopic(state.id);
      const n = Math.min(CONFIG.examSize, t.total);
      return { title: t.title, badge: `<span class="intro-badge" style="--c:var(--teal)">${icon('list', 38, 2)}</span>`, tags: [], n, lesson: t.lesson };
    }
    const { picks } = state.build;
    const wrong = picks.filter((p) => p.wrong).length;
    const fresh = picks.filter((p) => p.fresh).length;
    return {
      title: L('امتحان على قدك', 'امتحان على مقاسك'), badge: `<span class="intro-badge" style="--c:var(--terracotta)">${icon('target', 38, 2)}</span>`,
      tags: [wrong ? chip('redo', `${wrong} ${L('غلطتي فيهم', 'أخطأت فيها')}`) : '', fresh ? chip('star', `${fresh} ${L('جداد', 'جديدة')}`) : ''].filter(Boolean),
      n: picks.length, images: picks.map((p) => p.make().image).filter(Boolean),
    };
  }

  function viewIntro() {
    const info = introInfo();
    if (info.images) cacheFiles(info.images); // the series' pictures are ready before the first question
    const need = Math.round(info.n * CONFIG.passRatio);
    const exam = state.mode === 'exam';
    const noVoice = !Voice.available();
    return `
      ${nav('')}
      <section class="page">
        <div class="intro-head">
          ${info.badge}
          <h1>${esc(info.title)}</h1>
          ${info.tags.length ? `<div class="chips center">${info.tags.join('')}</div>` : ''}
        </div>
        ${group(`
          ${row({ ic: 'list', color: 'var(--tint)', title: L('الأسئلة', 'الأسئلة'), value: info.n })}
          ${row({ ic: 'clock', color: 'var(--gold)', title: L('الوقت', 'الوقت'), value: exam ? `${CONFIG.secondsPerQuestion} ${L('ثانية', 'ثانية')}` : '-' })}
          ${row({ ic: 'flag', color: 'var(--terracotta)', title: L('باش تنجح', 'للنجاح'), value: `${need}/${info.n}` })}
          ${info.best != null ? row({ ic: 'trophy', color: 'var(--green)', title: L('أحسن نتيجة', 'أفضل نتيجة'), value: `${info.best}/${info.n}` }) : ''}
        `, 'icons')}
        <div class="seg lg" role="group">
          <button data-act="intro-mode" data-mode="exam" aria-pressed="${exam}">${icon('clock', 16, 2.2)} ${L('امتحان', 'امتحان')}</button>
          <button data-act="intro-mode" data-mode="train" aria-pressed="${!exam}">${icon('book', 16, 2.2)} ${L('تدريب', 'تدريب')}</button>
        </div>
        ${section('', group(row({ ic: Voice.on() ? 'sound' : 'mute', color: 'var(--indigo)', title: L('الصوت', 'الصوت'), tail: switchEl('voice', Voice.on(), L('الصوت', 'الصوت'), noVoice) }), 'icons'),
          noVoice ? L('ما كاينش صوت عربي فهاد الجهاز.', 'لا يوجد صوت عربي في هذا الجهاز.') : '')}
        ${info.lesson ? group(row({ act: 'lesson', id: info.lesson, ic: 'book', color: 'var(--teal)', title: L('الدرس', 'الدرس') }), 'icons') : ''}
      </section>
      <div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="begin">${icon('play', 18, 2.2)} ${L('ابدا', 'ابدأ')}</button></div>`;
  }

  function beginIntro() {
    Store.set('mode', state.mode);
    if (state.kind === 'series') startSeries(state.id, state.mode, true);
    else if (state.kind === 'category') startCategory(state.id, state.mode, true);
    else launchQuiz(state.build.questions, state.mode, { type: 'custom' }, L('امتحان على قدك', 'امتحان على مقاسك'), true);
  }

  /* ---------------- Quiz ---------------- */
  function answerList(q, chosen, reveal) {
    return q.answers.map((a) => {
      const cls = !reveal ? '' : q.correct.includes(a.n) ? 'is-correct' : chosen.includes(a.n) ? 'is-wrong' : '';
      const mark = !reveal ? '' : q.correct.includes(a.n) ? icon('check', 20, 2.6) : chosen.includes(a.n) ? icon('close', 20, 2.6) : '';
      return `<button class="row answer ${cls}" data-act="toggle" data-n="${a.n}" aria-pressed="${chosen.includes(a.n)}" ${reveal ? 'disabled' : ''}>
          <span class="n">${a.n}</span><span class="grow">${esc(a.text)}</span><span class="mark">${mark}</span>
        </button>`;
    }).join('');
  }

  function qMedia(q, num) {
    if (q.svg) return `<div class="sign-hero"><span class="sign-svg">${q.svg}</span></div>`;
    if (!q.image) return '';
    return `
      <div class="q-media">
        <img src="${esc(q.image)}" alt="${num}" data-act="zoom" draggable="false" decoding="async">
        <span class="q-num">${num}</span>
        <button class="zoom-btn" data-act="zoom" aria-label="${L('كبر', 'تكبير')}">${icon('zoom', 18, 2)}</button>
      </div>`;
  }

  const topicTag = (q) => `<span class="q-topic">${esc(getTopic(q.topic)?.title || '')}</span>`;
  const speakerBtn = () => `<button class="nav-icon ${Voice.on() ? '' : 'off'} ${Voice.speaking ? 'speaking' : ''}" id="speaker" data-act="voice-toggle" aria-label="${L('الصوت', 'الصوت')}" ${Voice.available() ? '' : 'hidden'}>${icon(Voice.on() ? 'sound' : 'mute', 24, 1.9)}</button>`;

  function paintSpeaker() {
    const el = document.getElementById('speaker');
    if (el) el.outerHTML = speakerBtn();
  }

  function feedbackCard(q, res, { review = false } = {}) {
    const deck = !res.ok && deckFor(q.topic);
    const late = res.timedOut && !res.chosen.length;
    const cls = res.ok ? 'ok' : late ? 'time' : 'bad';
    const head = res.ok ? L('صحيح', 'صحيح') : late ? L('سالا الوقت', 'انتهى الوقت') : L('غالط', 'خطأ');
    const yours = review && res.chosen.length ? `${L('نتا', 'أنت')}: ${res.chosen.join(' و ')} · ` : '';
    return `
      <div class="card feedback ${cls}">
        <div class="feedback-head">${badge(res.ok ? 'check' : late ? 'clock' : 'close')}<div><b>${head}</b><small>${yours}${L('الصحيح', 'الصحيح')}: ${q.correct.join(' و ')}</small></div></div>
        ${q.explanation ? `<p>${esc(q.explanation)}</p>` : ''}
        ${deck ? `<button class="btn btn-tinted btn-sm rule-link" data-act="rule-deck" data-id="${deck.id}">${icon('bulb', 16, 2.2)} ${L('القاعدة الذهبية', 'القاعدة الذهبية')}</button>` : ''}
      </div>`;
  }

  function viewQuiz() {
    const q = currentQ();
    const total = state.questions.length;
    const reveal = state.revealed;
    const res = state.answers[q.uid];
    const exam = state.mode === 'exam';
    const keys = [1, 2, 3, 4].map((n) => {
      const exists = q.answers.some((a) => a.n === n);
      return `<button class="key" data-act="toggle" data-n="${n}" aria-pressed="${state.selection.includes(n)}" ${!exists ? 'disabled' : ''}>${n}</button>`;
    }).join('');

    const timer = exam ? `
      <div class="timer ${state.waiting ? 'wait' : ''}" id="timer">
        <svg viewBox="0 0 50 50"><circle class="track" cx="25" cy="25" r="21"/><circle class="bar" cx="25" cy="25" r="21" stroke-dasharray="131.9" stroke-dashoffset="0"/></svg>
        <b>${state.timeLeft}</b>
      </div>` : '';

    return `
      <header class="nav quiz-nav solid">
        <div class="nav-side"><button class="nav-icon" data-act="quit" aria-label="${L('خروج', 'خروج')}">${icon('close', 24, 2.2)}</button></div>
        <div class="q-count">${state.index + 1} / ${total}<small>${esc(state.title)}</small></div>
        <div class="nav-side end">${speakerBtn()}${timer}</div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <section class="page">
        ${qMedia(q, state.index + 1)}
        <div class="q-block">
          ${!exam || reveal ? topicTag(q) : ''}
          <p class="q-text">${esc(q.question)}</p>
        </div>
        <div class="answers">${answerList(q, reveal ? res.chosen : state.selection, reveal)}</div>
        ${reveal ? feedbackCard(q, res) : ''}
      </section>
      <div class="bottom-bar">
        ${reveal
          ? `<button class="btn btn-filled btn-block" data-act="next">${state.index < total - 1 ? L('الجاي', 'التالي') : L('النتيجة', 'النتيجة')} ${icon('fwd', 18, 2.4)}</button>`
          : `<nav class="keypad">${keys}<button class="btn btn-gray" data-act="clear">${L('تصحيح', 'تصحيح')}</button><button class="btn btn-filled" data-act="validate">${L('موافق', 'موافق')}</button></nav>`}
      </div>`;
  }

  function updateSelectionUI() {
    app.querySelectorAll('[data-act="toggle"]').forEach((el) => {
      el.setAttribute('aria-pressed', String(state.selection.includes(Number(el.dataset.n))));
    });
  }

  function paintTimer() {
    const el = document.getElementById('timer');
    if (!el) return;
    el.querySelector('b').textContent = state.timeLeft;
    el.querySelector('.bar').style.strokeDashoffset = String(131.9 * (1 - state.timeLeft / CONFIG.secondsPerQuestion));
    el.classList.toggle('low', state.timeLeft <= 5);
    el.classList.toggle('wait', !!state.waiting);
  }

  function startTimer() {
    stopTimer();
    if (state.screen !== 'quiz' || state.mode !== 'exam' || state.revealed) return;
    paintTimer();
    timerId = setInterval(() => {
      state.timeLeft--;
      paintTimer();
      if (state.timeLeft <= 0) validate(true);
    }, 1000);
  }

  /* ---------------- Results: analysis of this series ---------------- */
  function seriesTopics(questions, answers) {
    const by = new Map();
    questions.forEach((q) => {
      const t = by.get(q.topic) || { id: q.topic, title: getTopic(q.topic)?.title || '', n: 0, ok: 0 };
      t.n++; if (answers[q.uid]?.ok) t.ok++;
      by.set(q.topic, t);
    });
    return [...by.values()].sort((a, b) => a.ok / a.n - b.ok / b.n || b.n - a.n);
  }

  function viewResults() {
    const { score, total, questions, answers } = state;
    const need = Math.round(total * CONFIG.passRatio);
    const pass = score >= need;
    const wrong = questions.map((q, i) => (answers[q.uid]?.ok ? -1 : i)).filter((i) => i >= 0);
    const late = questions.filter((q) => answers[q.uid]?.timedOut && !answers[q.uid].chosen.length).length;
    const topics = seriesTopics(questions, answers);
    const good = topics.filter((t) => t.ok === t.n);
    const bad = topics.filter((t) => t.ok / t.n < CONFIG.passRatio);
    const r = readiness();

    const title = score === total ? L('برافو', 'أحسنت') : pass ? L('نجحتي', 'نجحت') : L('ما نجحتيش', 'لم تنجح');
    const sub = score === total ? L('كاع الأجوبة صحاح', 'كل الأجوبة صحيحة') : L(`خاصك ${need}/${total}`, `المطلوب ${need}/${total}`);

    const lines = [];
    if (good.length) lines.push(['check', 'var(--green)', names(good, 4)]);
    if (bad.length) lines.push(['close', 'var(--red)', bad.slice(0, 3).map((t) => `${t.title} ${t.ok}/${t.n}`).join('، ')]);
    if (late) lines.push(['clock', 'var(--orange)', L(`سالا الوقت ف${nQ(late)}`, `انتهى الوقت في ${nQ(late)}`)]);

    const cells = questions.map((q, i) => `<button class="${answers[q.uid]?.ok ? 'ok' : 'bad'}" data-act="review" data-i="${i}" aria-label="${i + 1}">${i + 1}</button>`).join('');

    return `
      ${nav(L('النتيجة', 'النتيجة'), { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">${L('سالي', 'تم')}</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'} ${score === total ? 'perfect' : ''}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>/ ${total}</small>` })}
          <h1>${title}</h1>
          <p>${sub}</p>
        </div>

        <div class="kpis">
          <div class="kpi green">${icon('check', 18, 2.6)}<b>${score}</b><span>${L('صحيح', 'صحيح')}</span></div>
          <div class="kpi red">${icon('close', 18, 2.6)}<b>${total - score - late}</b><span>${L('غالط', 'خطأ')}</span></div>
          <div class="kpi ${late ? 'orange' : ''}">${icon('clock', 18, 2.2)}<b>${late}</b><span>${L('سالا الوقت', 'انتهى الوقت')}</span></div>
        </div>

        ${lines.length ? `<div class="card summary">${lines.map(([ic, c, t]) => `<div class="summary-line"><span class="badge-ico" style="--c:${c}">${icon(ic, 13, 3)}</span><span>${esc(t)}</span></div>`).join('')}</div>` : ''}

        ${section(L('حسب النوع', 'حسب الصنف'), group(topics.map((t) => {
          const v = pct(t.ok / t.n);
          const lvl = t.ok === t.n ? 'top' : v >= pct(CONFIG.passRatio) ? 'good' : v >= 50 ? 'mid' : 'weak';
          return `<div class="row topic-row"><span class="top"><b>${esc(t.title)}</b><span class="val lvl-${lvl}">${t.ok}/${t.n}</span></span>${meter(v, lvl)}</div>`;
        }).join('')))}

        ${section(L('راجع', 'راجع'), group(`
          ${row({ act: 'review-wrong', ic: 'close', color: 'var(--red)', title: L('الغالطين', 'الأخطاء'), value: wrong.length, attrs: wrong.length ? '' : 'disabled' })}
          ${row({ act: 'review-all', ic: 'list', color: 'var(--tint)', title: L('كاع الأسئلة', 'كل الأسئلة'), value: total })}
        `, 'icons'))}

        <div class="card"><div class="num-grid">${cells}</div></div>

        ${group(`
          <button class="row" data-act="profile">
            ${ring(r.value, { size: 'sm', cls: `s-${r.key}` })}
            <span class="row-text"><b>${L('التحليل ديالي', 'تحليلي')}</b><small>${esc(r.label)}</small></span>
            <span class="chev">${icon('fwd', 18, 2.4)}</span>
          </button>`)}

        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="restart">${icon('redo', 18, 2.2)} ${L('عاود', 'أعد')}</button>
          ${wrong.length ? `<button class="btn btn-tinted btn-block" data-act="retry-wrong">${L('عاود الغالطين', 'أعد الأخطاء')} (${wrong.length})</button>` : ''}
        </div>
      </section>`;
  }

  /* ---------------- Review: one question per card, swipe to move ---------------- */
  function viewReview() {
    const { list, pos } = state;
    const i = list[pos];
    const q = state.questions[i];
    const res = state.answers[q.uid] || { chosen: [], ok: false };
    return `
      ${nav(state.filter === 'wrong' ? L('الغالطين', 'الأخطاء') : L('كاع الأسئلة', 'كل الأسئلة'), { cls: 'solid', backLabel: L('النتيجة', 'النتيجة') })}
      <section class="page">
        <div class="deck" id="deck">
          ${qMedia(q, i + 1)}
          <div class="q-block">${topicTag(q)}<p class="q-text">${esc(q.question)}</p></div>
          <div class="answers">${answerList(q, res.chosen, true)}</div>
          ${feedbackCard(q, res, { review: true })}
        </div>
      </section>
      <div class="bottom-bar">
        <div class="pager">
          <button class="round-btn" data-act="review-step" data-d="-1" aria-label="${L('اللي قبل', 'السابق')}" ${pos === 0 ? 'disabled' : ''}>${icon('back', 22, 2.4)}</button>
          <div class="count">${pos + 1} / ${list.length}</div>
          <button class="round-btn" data-act="review-step" data-d="1" aria-label="${L('اللي من بعد', 'التالي')}" ${pos === list.length - 1 ? 'disabled' : ''}>${icon('fwd', 22, 2.4)}</button>
        </div>
      </div>`;
  }

  const DECKS = ['review', 'rule-deck'];
  function reviewStep(d) {
    const to = state.pos + d;
    if (!DECKS.includes(state.screen) || to < 0 || to >= state.list.length) return false;
    state.pos = to;
    render(d > 0 ? 'step' : 'step-back');
    return true;
  }

  // Swipe: in a right-to-left layout the next card sits on the left, so dragging to the right shows it.
  let drag = null;
  let dragged = false;
  app.addEventListener('pointerdown', (e) => {
    const deck = e.target.closest('#deck');
    if (!deck || !DECKS.includes(state.screen) || e.button > 0) return;
    if (e.pointerType === 'mouse') e.preventDefault();
    drag = { x: e.clientX, y: e.clientY, deck, id: e.pointerId, on: false, dx: 0 };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      if (Math.abs(dx) < 12) return;
      drag.on = true;
    }
    const edge = (dx > 0 && state.pos === state.list.length - 1) || (dx < 0 && state.pos === 0);
    drag.dx = edge ? dx / 4 : dx;
    drag.deck.style.transform = `translate3d(${drag.dx}px, 0, 0) rotate(${drag.dx / 60}deg)`;
    drag.deck.style.opacity = String(1 - Math.min(0.4, Math.abs(drag.dx) / 700));
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.on) return;
    dragged = true; setTimeout(() => { dragged = false; }, 50);
    const dir = Math.abs(d.dx) > 70 ? (d.dx > 0 ? 1 : -1) : 0;
    const to = state.pos + dir;
    const now = { transform: d.deck.style.transform, opacity: d.deck.style.opacity };
    if (dir && to >= 0 && to < state.list.length) {
      let moved = false;
      const goOn = () => { if (!moved) { moved = true; reviewStep(dir); } };
      d.deck.animate([now, { transform: `translate3d(${dir * 120}%, 0, 0) rotate(${dir * 6}deg)`, opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).onfinish = goOn;
      setTimeout(goOn, 240);
    } else {
      d.deck.style.transform = ''; d.deck.style.opacity = '';
      d.deck.animate([now, { transform: 'none', opacity: 1 }], { duration: 320, easing: EASE });
    }
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  app.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true);

  /* ---------------- Lessons ---------------- */
  function viewLessons() {
    const read = P.get('lessons.read', []);
    const rows = LESSONS.map((l, i) => row({
      act: 'lesson', id: l.id, lead: `<span class="num-badge ${read.includes(l.id) ? 'done' : ''}">${read.includes(l.id) ? icon('check', 16, 3) : i + 1}</span>`,
      title: esc(l.title),
    })).join('');
    return `
      ${nav(L('الدروس', 'الدروس'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('الدروس', 'الدروس'))}
        ${group(rows, 'icons')}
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
        case 'tip': return `<div class="callout tip">${icon('star', 18, 2)}<span>${esc(b.text)}</span></div>`;
        case 'warn': return `<div class="callout warn">${icon('sign', 18, 2)}<span>${esc(b.text)}</span></div>`;
        case 'signs': return signStrip(b.ids);
        default: return '';
      }
    }).join('');
    const prev = LESSONS[i - 1], nextL = LESSONS[i + 1];
    const topic = EXAM_TOPICS.find((t) => t.lesson === l.id);
    return `
      ${nav(esc(l.title), { collapsible: true, backLabel: L('الدروس', 'الدروس') })}
      <section class="page">
        <div>
          <p class="eyebrow">${i + 1} / ${LESSONS.length}</p>
          ${largeTitle(esc(l.title))}
        </div>
        <article class="card lesson-body">${body}</article>
        ${topic ? group(row({ act: 'practice', id: topic.id, ic: 'bolt', color: 'var(--purple)', title: L('تدرب', 'تدرّب'), sub: esc(topic.title) }), 'icons') : ''}
        <div class="btn-row">
          <button class="btn btn-gray" data-act="lesson-step" data-id="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'}>${icon('back', 18, 2.4)}</button>
          ${nextL
            ? `<button class="btn btn-filled" data-act="lesson-step" data-id="${esc(nextL.id)}">${L('الجاي', 'التالي')} ${icon('fwd', 18, 2.4)}</button>`
            : `<button class="btn btn-filled" data-act="tests">${L('السلاسل', 'السلاسل')} ${icon('fwd', 18, 2.4)}</button>`}
        </div>
      </section>`;
  }

  function markRead(id) {
    const read = P.get('lessons.read', []);
    if (!read.includes(id)) P.set('lessons.read', [...read, id]);
  }

  /* ---------------- Signs ---------------- */
  function viewSigns() {
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const groups = SIGNS.groups.map((g) => {
      const list = SIGNS.signs.filter((s) => s.group === g.id);
      const t = stats['sign:' + g.id];
      return row({
        act: 'sign-group', id: g.id, lead: `<span class="sign-svg sm">${list[0]?.svg || ''}</span>`, title: esc(g.title),
        value: t?.mastery != null ? `<span class="val lvl-${t.level}">${pct(t.mastery)}%</span>` : list.length,
      });
    }).join('');
    return `
      ${nav(L('علامات المرور', 'إشارات المرور'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('علامات المرور', 'إشارات المرور'))}
        ${group(`
          ${row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: L('امتحان سريع', 'اختبار سريع'), value: CONFIG.signsQuizLength })}
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--gold)', title: L('سلاسل العلامات', 'سلاسل الإشارات'), value: SIGN_SERIES.length })}
        `, 'icons')}
        ${section(L('الأنواع', 'الأصناف'), group(groups, 'icons'))}
      </section>`;
  }

  function viewSignGroup() {
    const g = getGroup(state.id);
    const list = SIGNS.signs.filter((s) => s.group === g.id);
    const items = P.get('items', {});
    return `
      ${nav(esc(g.title), { collapsible: true, backLabel: L('العلامات', 'الإشارات') })}
      <section class="page">
        <div>${largeTitle(esc(g.title))}</div>
        <div class="callout">${icon('info', 18, 2)}<span>${esc(g.rule)}</span></div>
        <div class="sign-grid">
          ${list.map((s) => {
            const h = items['s:' + s.id];
            const mark = h ? (h.at(-1) ? `<span class="sign-mark ok">${icon('check', 12, 3.4)}</span>` : `<span class="sign-mark bad">${icon('close', 12, 3.4)}</span>`) : '';
            return `<button class="sign-cell" data-act="sign" data-id="${esc(s.id)}">${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`;
          }).join('')}
        </div>
        <button class="btn btn-filled btn-block" data-act="practice" data-id="sign:${esc(g.id)}">${icon('bolt', 18, 2.2)} ${L('امتحن راسك', 'اختبر نفسك')}</button>
      </section>`;
  }

  function viewSign() {
    const s = getSign(state.id);
    const g = getGroup(s.group);
    const list = SIGNS.signs.filter((x) => x.group === s.group);
    const i = list.indexOf(s);
    return `
      ${nav(`${i + 1} / ${list.length}`, { cls: 'solid' })}
      <section class="page">
        <button class="sign-hero" data-act="zoom-sign" aria-label="${L('كبر', 'تكبير')}"><span class="sign-svg">${s.svg}</span></button>
        <div class="card sign-info">
          <span class="sign-code"><bdi>${esc(s.code)}</bdi></span>
          <h2>${esc(s.name)}</h2>
          ${fr(s.fr)}
          <p>${esc(s.desc)}</p>
        </div>
        <div class="btn-row">
          <button class="btn btn-gray" data-act="sign-step" data-id="${list[i - 1] ? esc(list[i - 1].id) : ''}" ${i > 0 ? '' : 'disabled'}>${icon('back', 18, 2.4)}</button>
          <button class="btn btn-gray" data-act="sign-step" data-id="${list[i + 1] ? esc(list[i + 1].id) : ''}" ${i < list.length - 1 ? '' : 'disabled'}>${icon('fwd', 18, 2.4)}</button>
        </div>
        <p class="note center">${esc(g.title)}</p>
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
        if (id === item.id) { cls = 'is-correct'; mark = icon('check', 20, 2.6); }
        else if (id === picked) { cls = 'is-wrong'; mark = icon('close', 20, 2.6); }
      }
      return `<button class="row answer ${cls}" data-act="pick-sign" data-id="${esc(id)}" ${picked ? 'disabled' : ''}>
          <span class="n">${k + 1}</span><span class="grow">${esc(o.name)}</span><span class="mark">${mark}</span>
        </button>`;
    }).join('');
    const ok = picked === item.id;
    return `
      <header class="nav quiz-nav solid">
        <div class="nav-side"><button class="nav-icon" data-act="back" aria-label="${L('خروج', 'خروج')}">${icon('close', 24, 2.2)}</button></div>
        <div class="q-count">${state.index + 1} / ${total}<small>${L('العلامات', 'الإشارات')}</small></div>
        <div class="nav-side end"></div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <section class="page">
        <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
        <p class="q-text">${L('شنو كتعني هاد العلامة؟', 'ماذا تعني هذه الإشارة؟')}</p>
        <div class="answers">${options}</div>
        ${picked ? `
        <div class="card feedback ${ok ? 'ok' : 'bad'}">
          <div class="feedback-head">${badge(ok ? 'check' : 'close')}<div><b>${ok ? L('صحيح', 'صحيح') : esc(s.name)}</b></div></div>
          <p>${esc(s.desc)}</p>
        </div>` : ''}
      </section>
      ${picked ? `<div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="next-sign">${state.index < total - 1 ? L('الجاية', 'التالية') : L('النتيجة', 'النتيجة')} ${icon('fwd', 18, 2.4)}</button></div>` : ''}`;
  }

  function viewSignsResult() {
    const { score, total } = state;
    const pass = score >= Math.round(total * CONFIG.passRatio);
    const wrong = state.results.filter((r) => !r.ok).map((r) => getSign(r.id));
    const title = score === total ? L('برافو', 'أحسنت') : pass ? L('مزيان', 'جيد') : L('راجع العلامات', 'راجع الإشارات');
    return `
      ${nav(L('النتيجة', 'النتيجة'), { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">${L('سالي', 'تم')}</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>/ ${total}</small>` })}
          <h1>${title}</h1>
        </div>
        ${wrong.length ? section(L('غلطتي فيهم', 'أخطأت فيها'), `<div class="sign-grid">${wrong.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>`) : ''}
        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="signs-retry">${icon('redo', 18, 2.2)} ${L('عاود', 'أعد')}</button>
          <button class="btn btn-tinted btn-block" data-act="profile">${icon('chart', 18, 2.2)} ${L('التحليل ديالي', 'تحليلي')}</button>
        </div>
      </section>`;
  }

  /* ---------------- Mistakes ---------------- */
  function viewMistakes() {
    const { questions, signs } = mistakeQuestions();
    const empty = !questions.length && !signs.length;
    return `
      ${nav(L('أخطائي', 'أخطائي'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('أخطائي', 'أخطائي'))}
        ${empty ? `
          <div class="card empty">
            ${icon('check', 52, 1.6)}
            <b>${L('ما كاين حتى غلط', 'لا توجد أخطاء')}</b>
            <button class="btn btn-filled" data-act="tests">${L('دوز سلسلة', 'ابدأ سلسلة')}</button>
          </div>` : `
          <button class="btn btn-filled btn-block" data-act="train-mistakes">${icon('redo', 18, 2.2)} ${L('راجع', 'راجع')} (${questions.length + signs.length})</button>`}
        ${questions.length ? section(`${L('الأسئلة', 'الأسئلة')} · ${questions.length}`, group(questions.map((q) => row({
          lead: q.image ? `<img class="thumb" src="${esc(q.image)}" alt="" loading="lazy">` : '',
          title: `<span class="clamp" style="font-size:15px">${esc(q.question)}</span>`, sub: esc(getTopic(q.topic)?.title || ''),
        })).join(''))) : ''}
        ${signs.length ? section(`${L('العلامات', 'الإشارات')} · ${signs.length}`, `<div class="sign-grid">${signs.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>`) : ''}
      </section>`;
  }

  /* ---------------- Settings ---------------- */
  function viewSettings() {
    const theme = Store.get('theme', 'light');
    const me = activeProfile();
    const noVoice = !Voice.available();
    return `
      ${nav(L('الإعدادات', 'الإعدادات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(L('الإعدادات', 'الإعدادات'))}
        ${group(row({ act: 'profiles', lead: avatarEl(me, 'md'), title: esc(me.name), sub: L('بدل ولا زيد ملف', 'تغيير أو إضافة ملف') }))}
        ${group(`
          <div class="row">${`<span class="row-icon" style="--c:var(--teal)">${icon('globe', 18, 2.2)}</span>`}<span class="row-text"><b>${L('اللغة', 'اللغة')}</b></span>${langSeg()}</div>
          <div class="row">${`<span class="row-icon" style="--c:var(--indigo)">${icon('moon', 18, 2.2)}</span>`}<span class="row-text"><b>${L('المظهر', 'المظهر')}</b></span>
            <div class="seg">${THEMES.map((t) => `<button data-act="set-theme" data-v="${t}" aria-pressed="${t === theme}">${themeLabel(t)}</button>`).join('')}</div></div>
        `, 'icons')}
        ${section('', group(`
          ${row({ ic: Voice.on() ? 'sound' : 'mute', color: 'var(--tint)', title: L('الصوت', 'الصوت'), tail: switchEl('voice', Voice.on(), L('الصوت', 'الصوت'), noVoice) })}
          ${row({ ic: 'shuffle', color: 'var(--gold)', title: L('خلط الأسئلة', 'خلط الأسئلة'), tail: switchEl('shuffle', Store.get('shuffle', false), L('خلط الأسئلة', 'خلط الأسئلة')) })}
          ${row({ ic: 'motion', color: 'var(--purple)', title: L('الحركة', 'الحركة'), tail: switchEl('motion', fullMotion(), L('الحركة', 'الحركة')) })}
        `, 'icons'), noVoice ? L('ما كاينش صوت عربي فهاد الجهاز.', 'لا يوجد صوت عربي في هذا الجهاز.') : '')}
        ${canCache ? section('', group(row({ act: 'download', ic: 'download', color: 'var(--green)', title: L('حمل التصاور', 'تحميل الصور'), sub: L('باش يخدمو بلا انترنيت', 'للعمل دون إنترنت'), value: `<span id="dl-value">${Offline.busy ? `${pct(Offline.done / Offline.total)}%` : ''}</span>`, chev: false }), 'icons')) : ''}
        ${section('', `<details class="group credits">
            <summary class="row"><span class="row-icon" style="--c:var(--gray)">${icon('info', 18, 2.2)}</span><span class="row-text"><b>${L('مصدر الصور', 'مصدر الصور')}</b></span><span class="chev">${icon('fwd', 18, 2.4)}</span></summary>
            <div class="body">
              <p>${L('العلامات: Wikimedia Commons (MA road sign، France road sign)، CC BY-SA / CC0 / الملكية العامة. صور الأسئلة: فيديوهات Code Amraoui Mehdi.', 'الإشارات: Wikimedia Commons (MA road sign، France road sign)، CC BY-SA / CC0 / الملكية العامة. صور الأسئلة: فيديوهات Code Amraoui Mehdi.')}</p>
              <ul>${SIGNS.signs.map((x) => `<li><a href="${esc(x.credit.url)}" target="_blank" rel="noopener"><bdi>${esc(x.credit.file)}</bdi></a> · <bdi>${esc(x.credit.author || '-')}</bdi> · <bdi>${esc(x.credit.license)}</bdi></li>`).join('')}</ul>
            </div>
          </details>`)}
        ${section('', group(row({ act: 'reset', ic: 'trash', color: 'var(--red)', title: `<span class="text-red">${L('مسح التقدم', 'حذف التقدم')}</span>`, chev: false }), 'icons'),
          L('القواعد الرسمية: مدونة السير (القانون 52.05).', 'القواعد الرسمية: مدونة السير (القانون 52.05).'))}
      </section>`;
  }

  // How many of the pictures are already on the phone.
  function paintOffline() {
    if (!canCache || Offline.busy) return;
    cachedCount().then((n) => {
      const el = document.getElementById('dl-value');
      if (el && !Offline.busy) el.textContent = n >= allMedia().length ? L('كاملين', 'مكتملة') : `${pct(n / allMedia().length)}%`;
    });
  }

  /* ---------------- Lightbox: the picture grows out of its place, with a small bounce ---------------- */
  function openLightbox(src, from) {
    if (!src) return;
    const box = document.createElement('div');
    box.className = 'lightbox';
    box.innerHTML = src.startsWith('<') ? `<div class="lb-svg">${src}</div>` : `<img src="${esc(src)}" alt="">`;
    document.body.appendChild(box);
    const pic = box.firstElementChild;
    const flip = (reverse) => {
      if (!from || !fullMotion()) return null;
      const a = from.getBoundingClientRect(), b = pic.getBoundingClientRect();
      if (!b.width) return null;
      const t = `translate(${a.left + a.width / 2 - (b.left + b.width / 2)}px, ${a.top + a.height / 2 - (b.top + b.height / 2)}px) scale(${a.width / b.width})`;
      const frames = [{ transform: t, opacity: 0.6 }, { transform: 'none', opacity: 1 }];
      return pic.animate(reverse ? frames.reverse() : frames, reverse ? { duration: 260, easing: 'ease-in', fill: 'forwards' } : { duration: 480, easing: POP });
    };
    box.animate([{ backgroundColor: 'rgba(0,0,0,0)' }, { backgroundColor: 'rgba(0,0,0,.9)' }], { duration: 260, easing: 'ease-out' });
    if (pic.tagName === 'IMG' && !pic.complete) pic.onload = () => flip(false); else flip(false);
    let closing = false;
    const close = () => {
      if (closing) return; closing = true;
      box.animate([{ backgroundColor: 'rgba(0,0,0,.9)' }, { backgroundColor: 'rgba(0,0,0,0)' }], { duration: 260, fill: 'forwards' });
      const an = flip(true);
      const rm = () => box.remove();
      if (an) an.onfinish = rm;
      setTimeout(rm, an ? 320 : 0);
    };
    box.addEventListener('click', close);
    box.close = close;
  }
  function currentImage() {
    const q = state.screen === 'review' ? state.questions[state.list[state.pos]] : currentQ();
    return q?.image;
  }

  function setVoice(on) {
    Store.set('voice', on);
    if (state.screen === 'quiz') {
      if (!on) {
        Voice.stop();
        if (state.waiting) { state.waiting = false; startTimer(); }
      } else if (!state.revealed) {
        Voice.say(currentQ(), () => { if (state.waiting) { state.waiting = false; startTimer(); } });
      }
      paintSpeaker();
    } else {
      render();
    }
  }

  /* ---------------- Events ---------------- */
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const { act, id } = el.dataset;
    switch (act) {
      case 'back': back(); break;
      case 'home': goHome(); break;
      case 'hub': go({ screen: 'hub', id }); break;
      case 'rules': go({ screen: 'rules' }); break;
      case 'rule-deck': { const d = RULES.find((x) => x.id === id); if (d) go({ screen: 'rule-deck', id, list: d.cards.map((_, k) => k), pos: Number(el.dataset.pos) || 0 }); break; }
      case 'drive': go({ screen: 'drive-play', id }); break;
      case 'tests': go({ screen: 'tests' }); break;
      case 'sign-series': go({ screen: 'sign-series' }); break;
      case 'lessons': go({ screen: 'lessons' }); break;
      case 'signs': go({ screen: 'signs' }); break;
      case 'mistakes': go({ screen: 'mistakes' }); break;
      case 'settings': go({ screen: 'settings' }); break;
      case 'profile': go({ screen: 'profile' }); break;
      case 'profiles': go({ screen: 'profiles' }); break;
      // onboarding & profiles
      case 'welcome-next': go({ ...state, step: 1 }); break;
      case 'set-lang': lang = el.dataset.v; Store.set('lang', lang); render(); break;
      case 'new-profile': go({ screen: 'profile-form', draft: { avatar: AVATARS[profiles().length % AVATARS.length].id } }); break;
      case 'edit-profile': { const p = activeProfile(); go({ screen: 'profile-form', draft: { id: p.id, name: p.name, avatar: p.avatar } }); break; }
      case 'pick-color': {
        state.draft.avatar = id;
        app.querySelectorAll('.color-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === id)));
        const pv = document.getElementById('avPreview');
        if (pv) { pv.style.setProperty('--c', getAvatar(id).c); pv.animate?.([{ transform: 'scale(.9)' }, { transform: 'none' }], { duration: 380, easing: POP }); }
        break;
      }
      case 'save-profile': saveProfileFromForm(); break;
      case 'switch-profile': Store.set('active', id); goHome(); break;
      case 'delete-profile': {
        const p = activeProfile();
        if (confirm(L(`تمسح الملف ديال «${p.name}»؟`, `حذف ملف «${p.name}»؟`))) { deleteProfile(p.id); resetTo(activeProfile() ? { screen: 'home' } : welcome()); }
        break;
      }
      // series: confirm screen, then the quiz
      case 'open-series': go({ screen: 'intro', kind: 'series', id, mode: Store.get('mode', 'exam') }); break;
      case 'category': go({ screen: 'intro', kind: 'category', id, mode: Store.get('mode', 'exam') }); break;
      case 'custom': go({ screen: 'intro', kind: 'custom', build: buildCustom(), mode: Store.get('mode', 'exam') }); break;
      case 'intro-mode': state.mode = el.dataset.mode; render(); break;
      case 'begin': beginIntro(); break;
      case 'voice': case 'voice-toggle': setVoice(!Voice.on()); break;
      case 'toggle': toggle(Number(el.dataset.n)); break;
      case 'clear': clearSelection(); break;
      case 'validate': validate(false); break;
      case 'next': next(); break;
      case 'quit': if (confirm(quitText())) { state.leaving = true; Voice.stop(); back(); } break;
      case 'restart': restartQuiz(); break;
      case 'retry-wrong': {
        const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
        launchQuiz(wrong, 'train', { type: 'retry' }, L('الغالطين', 'الأخطاء'), true);
        break;
      }
      // review
      case 'review': go({ ...state, screen: 'review', filter: 'all', list: state.questions.map((_, k) => k), pos: Number(el.dataset.i) }); break;
      case 'review-all': go({ ...state, screen: 'review', filter: 'all', list: state.questions.map((_, k) => k), pos: 0 }); break;
      case 'review-wrong': {
        const list = state.questions.map((q, k) => (state.answers[q.uid]?.ok ? -1 : k)).filter((k) => k >= 0);
        if (list.length) go({ ...state, screen: 'review', filter: 'wrong', list, pos: 0 });
        break;
      }
      case 'review-step': reviewStep(Number(el.dataset.d)); break;
      case 'zoom': openLightbox(currentImage(), app.querySelector('.q-media img')); break;
      case 'zoom-sign': openLightbox(getSign(state.id)?.svg, el.querySelector('.sign-svg')); break;
      case 'train-mistakes': {
        const m = mistakeQuestions();
        launchQuiz(shuffle([...m.questions, ...m.signs.map(signQuestion)]), 'train', { type: 'mistakes' }, L('الأخطاء', 'الأخطاء'));
        break;
      }
      case 'practice': practiceTopic(id); break;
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
      case 'download': downloadAll(); paintOfflineBusy(); break;
      case 'shuffle': Store.set('shuffle', !Store.get('shuffle', false)); render(); break;
      case 'motion': Store.set('motion', !fullMotion()); applyMotion(); render(); break;
      case 'set-theme': Store.set('theme', el.dataset.v); applyTheme(el.dataset.v); render(); break;
      case 'reset': {
        const p = activeProfile();
        if (confirm(L(`تمسح النتائج ديال «${p.name}»؟`, `حذف نتائج «${p.name}»؟`))) { Store.removePrefix(`p.${p.id}.`); render(); }
        break;
      }
    }
  });
  const paintOfflineBusy = () => { const el = document.getElementById('dl-value'); if (el) el.textContent = '0%'; };

  document.addEventListener('keydown', (e) => {
    const box = document.querySelector('.lightbox');
    if (box) { if (e.key === 'Escape') box.close(); return; }
    if (e.target.id === 'pName') {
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
    } else if (DECKS.includes(state.screen)) {
      if (e.key === 'ArrowLeft') { reviewStep(1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { reviewStep(-1); e.preventDefault(); }
    }
  });

  // The monogram follows the name as it is typed; the error goes away as soon as there is a name.
  app.addEventListener('input', (e) => {
    if (e.target.id === 'pName') {
      state.draft.name = e.target.value;
      const pv = document.getElementById('avPreview');
      if (pv) pv.textContent = ([...e.target.value.trim()][0] || '؟').toUpperCase();
      const err = document.getElementById('pErr'); if (err) err.hidden = true;
    }
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden) Voice.stop(); });

  render();
})();
