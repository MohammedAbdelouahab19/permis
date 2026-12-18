/* Permis B: prototype (vanilla JS).
 * Structure kept close to what the Flutter app will need:
 *   DATA    -> data/series.json (window.PERMIS_DATA)       => Flutter: assets + model classes
 *   SIGNS   -> data/signs.js   (window.PERMIS_SIGNS)       => Flutter: svg assets + Sign model
 *   LESSONS -> data/lessons.js (window.PERMIS_LESSONS)     => Flutter: json assets + Lesson model
 *   Store   -> localStorage wrapper (global keys)           => Flutter: shared_preferences
 *   P       -> per-profile storage ("permis.p.<id>.<key>")  => Flutter: one box per profile
 *   Stats   -> mastery / readiness computed from answers    => Flutter: a pure Dart service
 *   Voice   -> reads the question aloud (speechSynthesis)   => Flutter: flutter_tts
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

  const DATA = window.PERMIS_DATA || { questions: [], series: [], signSeries: [], categories: [], videos: [] };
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

  /* ---------------- Profiles ----------------
   * A profile is shown as a monogram (first letter of the name) on a color, like iOS Contacts.
   * The ids are the old avatar ids, so profiles made before keep their place in the list. */
  const AVATARS = [
    { id: 'car', c: '#007AFF' }, { id: 'taxi', c: '#FF9500' }, { id: 'moto', c: '#FF3B30' }, { id: 'bus', c: '#34C759' },
    { id: 'lion', c: '#AF52DE' }, { id: 'fox', c: '#FF2D55' }, { id: 'cat', c: '#5856D6' }, { id: 'panda', c: '#8E8E93' },
    { id: 'eagle', c: '#A2845E' }, { id: 'star', c: '#30B0C7' }, { id: 'rocket', c: '#00C7BE' }, { id: 'grad', c: '#32ADE6' },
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
  };
  const icon = (name, size = 22, sw = 2) => `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const avatarEl = (p, cls = 'md') => `<span class="avatar ${cls}" style="--c:${getAvatar(p?.avatar).c}" aria-hidden="true">${monogram(p?.name)}</span>`;
  const badge = (name, size = 16) => `<span class="badge-ico">${icon(name, size, 2.6)}</span>`;

  /* ---------------- Building blocks (iOS: navigation bar, inset grouped lists) ---------------- */
  // collapsible: the page starts with a large title, the bar shows the small one once it is scrolled away.
  function nav(title, { back = true, backLabel = 'رجوع', collapsible = false, start = '', end = '', cls = '' } = {}) {
    const left = back ? `<button class="nav-back" data-act="back" aria-label="${backLabel}">${icon('back', 24, 2.4)}<span>${backLabel}</span></button>` : start;
    return `
      <header class="nav ${collapsible ? 'collapsible' : ''} ${cls}">
        <div class="nav-side">${left}</div>
        <div class="nav-title">${title}</div>
        <div class="nav-side end">${end}</div>
      </header>`;
  }
  const largeTitle = (t, cls = '') => `<h1 class="large-title ${cls}">${t}</h1>`;
  const section = (header, body, footer = '', big = false) => `
    <section class="section">
      ${header ? `<h2 class="section-header${big ? ' big' : ''}">${header}</h2>` : ''}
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

  /* ---------------- Theme (light by default) ---------------- */
  const THEMES = ['light', 'dark', 'auto'];
  const THEME_LABEL = { light: 'فاتح', dark: 'داكن', auto: 'تلقائي' };
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
  }
  applyTheme(Store.get('theme', 'light'));

  /* ---------------- Question bank (series questions + generated sign questions) ---------------- */
  // Every question has a category (topic); series are lists of 40 question ids.
  const VIDEOS = Object.fromEntries((DATA.videos || []).map((v) => [v.key, v]));
  const QBANK = (DATA.questions || []).map((q) => ({ ...q, uid: `q:${q.id}`, youtubeId: VIDEOS[q.video]?.youtubeId }));
  const QBY = Object.fromEntries(QBANK.map((q) => [q.id, q]));
  const toSeries = (kind) => (s, i) => ({ ...s, kind, num: i + 1, qs: s.questions.map((id) => QBY[id]).filter(Boolean) });
  const SERIES = (DATA.series || []).map(toSeries('mixed'));
  const SIGN_SERIES = (DATA.signSeries || []).map(toSeries('signs'));
  const getSeries = (id) => SERIES.find((s) => s.id === id) || SIGN_SERIES.find((s) => s.id === id);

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
  // A category never answered is never called weak: it is simply not tested yet.
  const LEVEL_WORD = { none: 'مازال ما تيستيتي راسك', start: 'عاد بديتي', weak: 'ضعيف', mid: 'متوسط', good: 'مزيان', top: 'ممتاز' };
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

  const STATUS = { new: 'ما بديتيش', start: 'عاد بديتي', far: 'بعيد', progress: 'كتقدم', track: 'فالطريق', close: 'قريب', ready: 'واجد' };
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
    const untested = stats.filter((t) => t.level === 'none');
    const started = stats.filter((t) => t.level === 'start');
    const pending = untested.concat(started); // not enough answers to judge yet
    const value = pct(avg(stats.map((t) => (t.mastery ?? 0) * Math.min(1, t.seen / t.enough))));
    const examsLow = examAvg != null && examAvg < CONFIG.passRatio;

    let key, text;
    if (!seen) {
      key = 'new'; text = 'دوز أول سلسلة باش نعرفو النيفو ديالك.';
    } else if (!weak.length && !pending.length && !examsLow) {
      key = 'ready'; text = 'كتجاوب مزيان فكاع الأنواع وفالامتحانات. تقدر تدوز البيرمي.';
    } else if (seen < CONFIG.levelFrom) {
      key = 'start'; text = `باقي ليك ${nQ(CONFIG.levelFrom - seen)} باش نعطيوك النيفو ديالك.`;
    } else if (accuracy < 0.5) {
      key = 'far'; text = `الأجوبة الصحيحة باقيين قلال. بدا بالدروس${weak.length ? `، ومن بعد تدرب على ${names(weak)}` : ''}.`;
    } else if (accuracy < 0.7) {
      key = 'progress'; text = weak.length ? `كتقدم. ركز على ${names(weak)}.` : 'كتقدم. كمل باقي الأنواع.';
    } else if (value >= 60 && weak.length <= 3) {
      key = 'close';
      text = weak.length ? `قريب. راجع ${names(weak)} قبل الامتحان.`
        : pending.length ? `قريب. كمل الأسئلة ديال ${names(pending)}.`
        : `كاع الأنواع مزيانين. بقا غير تطلع المعدل ديال الامتحانات لـ${pct(CONFIG.passRatio)}%.`;
    } else {
      key = 'track';
      text = weak.length ? `كتجاوب مزيان. راجع ${names(weak)} وكمل باقي الأنواع.` : 'كتجاوب مزيان. كمل باقي الأنواع باش نتأكدو من النيفو.';
    }

    const needs = [];
    weak.slice(0, 2).forEach((t) => needs.push({ text: `راجع «${t.title}»: عندك ${pct(t.mastery)}%، والهدف ${pct(CONFIG.weakBelow)}%.`, act: 'practice', id: t.id, btn: 'تدرب' }));
    if (examsLow) needs.push({ text: `طلع المعدل ديال الامتحانات بالوقت لـ${pct(CONFIG.passRatio)}% (دابا ${pct(examAvg)}%).`, act: 'tests', btn: 'امتحان' });
    else if (exams.length < 3) needs.push({ text: exams.length ? 'دوز امتحانات آخرين بالوقت باش تتأكد.' : 'دوز سلسلة كاملة بالوقت باش تولف على الامتحان.', act: 'tests', btn: 'امتحان' });
    if (read < LESSONS.length) needs.push({ text: `قريتي ${read} من ${LESSONS.length} دروس.`, act: 'lessons', btn: 'الدروس' });

    return { key, value, label: STATUS[key], text, needs, exams, examAvg, accuracy, seen, stats, weak, good, untested, started, pending, read };
  }

  const level = (xp) => ({ n: Math.floor(xp / CONFIG.xpPerLevel) + 1, progress: (xp % CONFIG.xpPerLevel) / CONFIG.xpPerLevel });

  /* ---------------- Voice: the question is read aloud, like in the exam room ----------------
   * Uses an Arabic voice of the device. Without one the switch stays off and nothing is read. */
  const Voice = {
    ok: 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function',
    voice: null, speaking: false, seq: 0, guard: null,
    pick() {
      if (!this.ok) return;
      const vs = speechSynthesis.getVoices();
      this.voice = vs.find((v) => /^ar[-_]MA/i.test(v.lang)) || vs.find((v) => /^ar/i.test(v.lang)) || null;
    },
    available() { return this.ok && !!this.voice; },
    on() { return this.available() && Store.get('voice', true); },
    stop() {
      this.seq++; clearTimeout(this.guard); this.speaking = false;
      if (this.ok) speechSynthesis.cancel();
    },
    say(text, done) {
      this.stop();
      const id = this.seq;
      const end = () => { if (id !== this.seq) return; this.seq++; clearTimeout(this.guard); this.speaking = false; paintSpeaker(); done?.(); };
      const u = new SpeechSynthesisUtterance(text);
      u.voice = this.voice; u.lang = this.voice.lang; u.rate = 0.95;
      u.onend = end; u.onerror = end;
      this.speaking = true;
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

  /* ---------------- Motion ----------------
   * forward : the new page rises from the bottom while the old one fades away
   * back    : the page drops down and the one under it comes back
   * step/step-back : same screen, next question/lesson/sign: only the content moves sideways, the bars stay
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
    const shown = { transform: 'none', opacity: 1 };
    const at = (py) => ({ transform: `translate3d(0, ${py}px, 0)`, opacity: 0 });
    let out;
    if (!fullMotion()) {
      app.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      out = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    } else if (dir === 'forward') {
      app.animate([at(56), shown], { duration: 520, easing: EASE });
      out = layer.animate([shown, at(-18)], { duration: 260, easing: 'ease-out', fill: 'forwards' });
    } else {
      app.animate([at(-18), shown], { duration: 460, delay: 80, easing: EASE, fill: 'backwards' });
      out = layer.animate([shown, at(72)], { duration: 340, easing: 'cubic-bezier(.4, 0, .9, .6)', fill: 'forwards' });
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
    if (!stack.length) { state = activeProfile() ? { screen: 'home' } : welcome(); render('back'); return; }
    goingHome = true;
    history.go(-stack.length);
  }
  function resetTo(next) { stopTimer(); stack = []; history.replaceState({ d: 0 }, ''); state = next; render('forward'); }
  window.addEventListener('popstate', (e) => {
    stopTimer();
    const motion = e.hasUAVisualTransition ? 'none' : 'back'; // the phone's own swipe-back already animated it
    if (goingHome) { goingHome = false; stack = []; state = activeProfile() ? { screen: 'home' } : welcome(); render(motion); return; }
    if (!stack.length) { render(); return; }
    if (state.screen === 'quiz' && !state.leaving && !confirm('بغيتي تخرج من السلسلة؟ الأجوبة اللي درتي غادي يتسجلو.')) {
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
    launchQuiz(qs, mode, { type: 'series', seriesId }, s.title, replace);
  }

  // Series made of one category (type of question): up to 40 random questions of that type.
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
    if (!Voice.on()) return;
    state.waiting = state.mode === 'exam';
    Voice.say(speechText(currentQ()), () => {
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
    addHistory({ kind: 'signs', mode: 'quiz', title: 'امتحان العلامات', score, total: state.items.length });
    go({ ...state, screen: 'signs-result', score, total: state.items.length }, true);
  }

  /* ---------------- Render ---------------- */
  const VIEWS = {
    welcome: viewWelcome,
    home: viewHome,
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
    profiles: viewProfiles,
  };

  // kind: 'forward' | 'back' | 'step' | 'step-back' | 'none' (new page, no motion) | 'reveal' | undefined (refresh in place)
  function render(kind, scrollY = 0) {
    stopTimer();
    if (!activeProfile() && state.screen !== 'welcome') state = welcome();
    const html = (VIEWS[state.screen] || viewHome)();
    const slide = (kind === 'forward' || kind === 'back') && app.hasChildNodes() && canAnimate();
    const step = (kind === 'step' || kind === 'step-back') && canAnimate();
    const oldProgress = step && app.querySelector('.progress > i')?.style.width;
    const old = slide ? detachPage() : null;
    app.innerHTML = html;
    app.classList.toggle('fill-in', kind === 'forward'); // rings and bars fill up on a new page only
    readQuestion();
    if (state.screen === 'quiz' && state.mode === 'exam' && !state.revealed && !state.waiting) startTimer();
    else paintTimer();
    if (kind && kind !== 'reveal') window.scrollTo(0, scrollY);
    onScroll();
    if (slide) slidePages(old, kind);
    if (step) stepContent(kind, oldProgress);
    if (kind === 'reveal') app.querySelector('.feedback')?.scrollIntoView({ block: 'nearest', behavior: fullMotion() ? 'smooth' : 'auto' });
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

  function topicRow(t, { act = 'practice', note = null } = {}) {
    const m = t.mastery;
    const left = t.enough - t.seen;
    const info = note ?? (t.level === 'none' ? `${t.total} ${t.kind === 'sign' ? 'علامة' : 'سؤال'}`
      : t.level === 'start' ? `جاوبتي على ${t.seen}. باقي ${nQ(Math.max(1, left))} باش نحكمو`
      : `جاوبتي على ${t.seen} من ${t.total}`);
    return `
      <button class="row topic-row" data-act="${act}" data-id="${esc(t.id)}">
        <span class="top"><b>${esc(t.title)}</b>${t.level === 'none' ? '' : `<span class="val lvl-${t.level}">${m == null || t.level === 'start' ? LEVEL_WORD[t.level] : `${pct(m)}% · ${LEVEL_WORD[t.level]}`}</span>`}</span>
        ${t.level === 'none' ? '' : meter(m == null ? null : pct(m), t.level)}
        <small>${info}</small>
      </button>`;
  }
  // What needs work comes first.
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
        aria-label="${esc(s.title)}${shown != null ? `، أحسن نتيجة ${shown} من ${n}` : ''}"><b>${s.num}</b><small>${shown != null ? `${shown}/${n}` : '&nbsp;'}</small></button>`;
    }).join('')}</div>
    <div class="legend"><span><i style="--c:var(--green)"></i>نجحتي</span><span><i style="--c:var(--red)"></i>ما نجحتيش</span><span><i class="dot" style="--c:var(--blue)"></i>تدربتي فيها</span></div>`;
  }

  // The next series to do: the first one not passed yet.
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
          <div class="onb-hero">
            <span class="app-icon">${getSign('yield')?.svg || ''}</span>
            <h1>Permis B</h1>
            <p>تعلم كود الطريق وتوجد للامتحان ديال رخصة السياقة.</p>
          </div>
          <div class="features">
            <div class="feature">${icon('tests', 34, 1.7)}<div><b>${QBANK.length} سؤال ف${SERIES.length} سلسلة</b><span>كل سلسلة فيها ${CONFIG.examSize} سؤال مخلطين، بالوقت والصوت بحال الامتحان.</span></div></div>
            <div class="feature">${icon('chart', 34, 1.7)}<div><b>النيفو ديالك فكل نوع</b><span>من بعد كل سلسلة كتعرف فين نتا مزيان وشنو خاصك تراجع.</span></div></div>
            <div class="feature">${icon('phone', 34, 1.7)}<div><b>كلشي فهاد التليفون</b><span>بلا حساب. النتائج ديالك كتبقى عندك.</span></div></div>
          </div>
          <div class="onb-foot">
            <button class="btn btn-filled btn-block" data-act="welcome-next">متابعة</button>
          </div>
        </section>`;
    }
    return `
      ${nav('')}
      <section class="onb" style="padding-top:8px">
        <div class="onb-hero">
          <div class="monogram-preview"><span class="avatar xl" id="avPreview" style="--c:${getAvatar(d.avatar).c}">${monogram(d.name || '؟')}</span></div>
          <h1>شنو سميتك؟</h1>
          <p>كل شخص عندو الملف ديالو، والنتائج ديالو بوحدهم.</p>
        </div>
        ${nameAndColor(d)}
        <div class="onb-foot">
          <button class="btn btn-filled btn-block" data-act="save-profile">ابدا</button>
        </div>
      </section>`;
  }

  function nameAndColor(d) {
    return `
      <div class="group"><input id="pName" class="field-input" type="text" maxlength="20" autocomplete="off" enterkeyhint="done" placeholder="السمية" aria-label="السمية" value="${esc(d.name || '')}"></div>
      <p class="field-error" id="pErr" hidden>كتب السمية ديالك</p>
      <h2 class="section-header" style="margin-top:22px">اللون</h2>
      <div class="group color-grid" role="radiogroup" aria-label="اللون">
        ${AVATARS.map((x) => `<button class="color-opt" role="radio" style="--c:${x.c}" data-act="pick-color" data-id="${x.id}" aria-checked="${x.id === d.avatar}" aria-label="${x.id}"></button>`).join('')}
      </div>`;
  }

  /* ---------------- Home ---------------- */
  function viewHome() {
    const me = activeProfile();
    const r = readiness();
    const m = mistakeQuestions();
    const mistakes = m.questions.length + m.signs.length;
    const nx = nextSeries();
    const nxBest = P.get(`stats.${nx.id}.exam`, null)?.best;
    const date = new Date().toLocaleDateString('ar-MA', { weekday: 'long', day: 'numeric', month: 'long' });
    const signsBest = P.get('signs.best', null);

    return `
      ${nav('الرئيسية', {
        collapsible: true, back: false,
        start: `<button class="nav-icon" data-act="profile" aria-label="الملف ديالي">${avatarEl(me, 'sm')}</button>`,
        end: `<button class="nav-icon" data-act="settings" aria-label="الإعدادات">${icon('gear', 24, 1.8)}</button>`,
      })}
      <section class="page">
        <div>
          <p class="eyebrow">${esc(date)}</p>
          ${largeTitle(`مرحبا، ${esc(me.name)}`)}
        </div>

        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow">
            <span class="ready-top"><b>الجاهزية للامتحان</b>${statusPill(r)}</span>
            <p>${esc(r.text)}</p>
          </span>
          <span class="chev">${icon('fwd', 18, 2.4)}</span>
        </button>

        <div class="card next-card">
          <div>
            <span class="t">السلسلة الجاية</span>
            <h2>${esc(nx.title)}</h2>
          </div>
          <div class="meta"><span>${CONFIG.examSize} سؤال</span><span>${CONFIG.secondsPerQuestion} ثانية للسؤال</span>${nxBest != null ? `<span>أحسن نتيجة ${nxBest}/${nx.qs.length}</span>` : ''}</div>
          <button class="btn btn-filled btn-block" data-act="open-series" data-id="${esc(nx.id)}">${nxBest != null ? 'عاود السلسلة' : 'ابدا السلسلة'}</button>
        </div>

        ${section('الامتحانات', group(`
          ${row({ act: 'tests', ic: 'tests', color: 'var(--blue)', title: 'السلاسل', sub: `${SERIES.length} سلسلة · ${QBANK.length} سؤال` })}
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--orange)', title: 'سلاسل العلامات', sub: `${SIGN_SERIES.length} سلاسل · العلامات والوضعيات فالطريق` })}
          ${row({ act: 'custom', ic: 'target', color: 'var(--pink)', title: 'امتحان على قدك', sub: r.weak.length ? `${r.weak.length} أنواع خاصك تراجعهم` : 'أسئلة مختارة على حساب الأجوبة ديالك' })}
        `, 'icons'))}

        ${section('التعلم', group(`
          ${row({ act: 'lessons', ic: 'book', color: 'var(--green)', title: 'الدروس', value: `${r.read}/${LESSONS.length}` })}
          ${row({ act: 'signs', ic: 'sign', color: 'var(--red)', title: 'علامات المرور', value: SIGNS.signs.length })}
          ${row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: 'امتحان العلامات السريع', value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : null })}
        `, 'icons'))}

        ${section('ديالي', group(`
          ${row({ act: 'mistakes', ic: 'redo', color: 'var(--indigo)', title: 'أخطائي', value: mistakes || null })}
          ${row({ act: 'profile', ic: 'chart', color: 'var(--teal)', title: 'التحليل ديالي', sub: 'نقاط القوة ونقاط الضعف' })}
        `, 'icons'))}
      </section>`;
  }

  /* ---------------- Profile: create / edit ---------------- */
  function viewProfileForm() {
    const d = state.draft;
    return `
      ${nav(d.id ? 'تعديل الملف' : 'ملف جديد', { end: `<button class="nav-back" data-act="save-profile" style="font-weight:600">حفظ</button>` })}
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
        act: 'switch-profile', id: p.id, lead: avatarEl(p, 'md'), title: esc(p.name), sub: `${xp} نقطة · المستوى ${level(xp).n}`,
        chev: p.id !== active, tail: p.id === active ? `<span style="color:var(--blue);display:flex">${icon('check', 20, 2.6)}</span>` : '',
      });
    }).join('');
    return `
      ${nav('الملفات', { collapsible: true })}
      <section class="page">
        ${largeTitle('الملفات')}
        ${section('', group(rows + row({ act: 'new-profile', title: '<span style="color:var(--blue)">زيد ملف جديد</span>', lead: `<span class="avatar md" style="--c:var(--fill);color:var(--blue)">${icon('plus', 20, 2.4)}</span>`, chev: false }), ''), 'كل ملف لشخص واحد: النتائج والأخطاء ديالو بوحدهم.')}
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
    const examOnly = (list) => list.filter((t) => t.kind === 'exam');
    const signOnly = (list) => list.filter((t) => t.kind === 'sign');

    const chart = recent.length ? `
      <div class="hist" role="list" aria-label="نتائج آخر الامتحانات">
        <span class="hist-line" style="bottom:${pct(CONFIG.passRatio)}%"><i>${pct(CONFIG.passRatio)}%</i></span>
        ${recent.map((h, i) => {
          const v = pct(h.score / h.total);
          const ok = v >= pct(CONFIG.passRatio);
          const label = i === recent.length - 1 ? `<span class="hval">${v}%</span>` : ''; // label only the latest bar
          return `<button class="hbar ${ok ? 'ok' : 'bad'}" role="listitem" style="--h:${Math.max(4, v)}%" data-tip="${fmtDate(h.at)} · ${h.score}/${h.total}" aria-label="${fmtDate(h.at)}: ${h.score} من ${h.total}">${label}<i></i></button>`;
        }).join('')}
      </div>` : `<p class="muted small">ما دوزتي حتى سلسلة بالوقت. النتائج ديال الامتحانات غادي يبانو هنا.</p>`;

    const list = (items, opts) => group(items.map((t) => topicRow(t, opts)).join(''));
    const strong = r.good.slice().sort((a, b) => b.mastery - a.mastery);
    const weak = r.weak;

    return `
      ${nav(esc(me.name), { collapsible: true, end: `<button class="nav-back" data-act="edit-profile">تعديل</button>` })}
      <section class="page">
        <div class="profile-head">
          ${avatarEl(me, 'xl')}
          <h1>${esc(me.name)}</h1>
          <p>المستوى ${lv.n} · ${xp} نقطة</p>
        </div>

        <div class="card s-${r.key}">
          <div class="readiness">
            ${ring(r.value, { size: 'lg' })}
            <div class="grow">
              <span class="t">واش توجدتي للامتحان؟</span>
              ${statusPill(r)}
              <p>${esc(r.text)}</p>
            </div>
          </div>
          <div class="tally" role="list">
            ${[['lvl-top', 'مزيان', r.good.length], ['lvl-mid', 'متوسط', weak.filter((t) => t.level === 'mid').length],
              ['lvl-weak', 'ضعيف', weak.filter((t) => t.level === 'weak').length], ['lvl-none', 'ما تيستيتيش', r.pending.length]]
              .map(([c, w, n]) => `<span role="listitem" class="${c}${n ? '' : ' zero'}"><b>${n}</b>${w}</span>`).join('')}
          </div>
        </div>

        ${r.needs.length ? section('الخطوات الجاية', group(r.needs.slice(0, 3).map((n) => row({
          title: `<span style="font-size:15px">${esc(n.text)}</span>`,
          tail: `<button class="btn btn-tinted btn-sm" data-act="${n.act}" ${n.id ? `data-id="${esc(n.id)}"` : ''}>${n.btn}</button>`, chev: false,
        })).join(''))) : ''}

        ${section('نقاط القوة', strong.length ? list(strong) : '',
          strong.length ? 'الأنواع اللي فيهم أكثر من 80% ديال الأجوبة الصحيحة، على عدد كافي ديال الأسئلة.'
            : 'مازال ما كاين حتى نوع نقدرو نقولو فيه بلي نتا مزيان. كنحكمو غير ملي تجاوب على عدد كافي ديال الأسئلة.')}

        ${section('نقاط الضعف', weak.length ? list(weak) : '',
          weak.length ? `الأنواع اللي فيهم أقل من ${pct(CONFIG.weakBelow)}%. ضغط على نوع باش تتدرب عليه.`
            : r.seen ? 'ما عندك حتى نوع ضعيف دابا، فالأنواع اللي جاوبتي فيهم.' : 'ملي تجاوب على شي أسئلة، الأنواع اللي خاصك تراجع غادي يبانو هنا.')}

        ${r.started.length ? section('باقي ما كافيش باش نحكمو', list(r.started.slice().sort(byNeed)), 'جاوبتي على شوية ديال الأسئلة فهاد الأنواع. كمل باش نعرفو النيفو ديالك فيهم.') : ''}

        ${r.untested.length ? section('مازال ما تيستيتي راسك فيهم', list(examOnly(r.untested).concat(signOnly(r.untested))),
          'ما نحكموش على نوع ما جاوبتي فيه على حتى سؤال. هادو ماشي نقاط ضعف.') : ''}

        ${section('الامتحانات بالوقت', `<div class="card">${chart}</div>`, recent.length ? `آخر ${recent.length}. الخط هو ${pct(CONFIG.passRatio)}%، النقطة اللي خاصك باش تنجح.` : '')}

        <div class="kpis">
          <div class="kpi"><b>${r.exams.length}</b><span>امتحانات بالوقت</span></div>
          <div class="kpi green"><b>${passed}</b><span>نجحتي فيهم</span></div>
          <div class="kpi"><b>${r.examAvg == null ? '-' : pct(r.examAvg) + '%'}</b><span>معدل آخر 5</span></div>
          <div class="kpi"><b>${answered ? pct(correct / answered) + '%' : '-'}</b><span>أجوبة صحيحة</span></div>
          <div class="kpi"><b>${r.seen}<small>/${ALL_UIDS.length}</small></b><span>أسئلة جاوبتي عليهم</span></div>
          <div class="kpi"><b>${streak()}</b><span>أيام متتالية</span></div>
        </div>

        ${section('', group(`
          ${row({ act: 'custom', title: '<span style="color:var(--blue)">امتحان على قدك</span>', sub: 'الأسئلة اللي غلطتي فيهم والأنواع الضعيفة' })}
          ${row({ act: 'profiles', title: '<span style="color:var(--blue)">بدل الملف</span>' })}
          ${row({ act: 'delete-profile', title: '<span class="text-red">مسح الملف</span>', chev: false })}
        `))}
      </section>`;
  }

  /* ---------------- Tests (series grid) ---------------- */
  function viewTests() {
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const need = Math.round(CONFIG.examSize * CONFIG.passRatio);
    const cats = EXAM_TOPICS.map((c) => {
      const t = stats[c.id];
      if (!t) return '';
      return row({
        act: 'category', id: c.id, title: esc(c.title), sub: `${t.total} سؤال`,
        value: `<span class="val lvl-${t.level}">${t.mastery == null || t.level === 'none' ? '' : pct(t.mastery) + '%'}</span>`,
      });
    }).join('');

    return `
      ${nav('الامتحانات', { collapsible: true })}
      <section class="page">
        ${largeTitle('الامتحانات')}
        ${section(`السلاسل (${SERIES.length})`, seriesGrid(SERIES), `كل سلسلة فيها ${CONFIG.examSize} سؤال من كاع الأنواع. باش تنجح خاصك ${need} جواب صحيح على الأقل، بحال الامتحان.`)}
        ${section('', group(`
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--orange)', title: 'سلاسل العلامات', sub: `${SIGN_SERIES.length} سلاسل ديال ${CONFIG.examSize} سؤال` })}
          ${row({ act: 'custom', ic: 'target', color: 'var(--pink)', title: 'امتحان على قدك', sub: 'أسئلة مختارة على حساب الأجوبة ديالك' })}
        `, 'icons'))}
        ${section('حسب النوع', group(cats), `كل مرة كناخدو ${CONFIG.examSize} سؤال من نفس النوع.`)}
        ${section('كيفاش', '', 'ختار الجواب بالرقم، ويمكن يكونو جوج أجوبة صحاح. «تصحيح» كيمسح الاختيار و«موافق» كيأكد. فالكلافيي: 1 حتى 4، Enter للتأكيد، Backspace للتصحيح.')}
      </section>`;
  }

  function viewSignSeries() {
    const signsBest = P.get('signs.best', null);
    return `
      ${nav('سلاسل العلامات', { collapsible: true })}
      <section class="page">
        ${largeTitle('سلاسل العلامات')}
        ${section(`السلاسل (${SIGN_SERIES.length})`, seriesGrid(SIGN_SERIES), `كل سلسلة فيها ${CONFIG.examSize} سؤال على العلامات والوضعيات فالطريق، بالصور ديالهم.`)}
        ${section('', group(row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: 'امتحان العلامات السريع', sub: `${CONFIG.signsQuizLength} علامات، شنو كتعني كل وحدة`, value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : null }), 'icons'))}
      </section>`;
  }

  /* ---------------- Intro: confirm before a series starts ---------------- */
  function introInfo() {
    if (state.kind === 'series') {
      const s = getSeries(state.id);
      const ex = P.get(`stats.${s.id}.exam`, null);
      const topics = new Set(s.qs.map((q) => q.topic)).size;
      return {
        title: s.title, badge: `<span class="intro-badge" style="--c:${s.kind === 'signs' ? 'var(--orange)' : 'var(--blue)'}">${s.num}</span>`,
        text: s.kind === 'signs' ? 'أسئلة على العلامات والوضعيات فالطريق.' : `أسئلة مخلطين من ${topics} أنواع، بحال الامتحان.`,
        n: s.qs.length, best: ex?.best,
      };
    }
    if (state.kind === 'category') {
      const t = getTopic(state.id);
      const n = Math.min(CONFIG.examSize, t.total);
      return { title: t.title, badge: `<span class="intro-badge">${icon('list', 38, 2)}</span>`, text: t.total > n ? `${n} سؤال عشوائي من ${t.total} ديال هاد النوع.` : 'كاع الأسئلة ديال هاد النوع.', n, lesson: t.lesson };
    }
    const { picks } = state.build;
    const wrong = picks.filter((p) => p.wrong).length;
    const fresh = picks.filter((p) => p.fresh).length;
    return {
      title: 'امتحان على قدك', badge: `<span class="intro-badge" style="--c:var(--pink)">${icon('target', 38, 2)}</span>`,
      text: `${picks.length} سؤال: ${wrong ? `${nQ(wrong)} غلطتي فيهم، ` : ''}${fresh ? `${nQ(fresh)} جداد عليك، ` : ''}والباقي من الأنواع اللي خاصك تراجع.`,
      n: picks.length,
    };
  }

  function viewIntro() {
    const info = introInfo();
    const need = Math.round(info.n * CONFIG.passRatio);
    const exam = state.mode === 'exam';
    const voiceNote = !Voice.ok ? 'هاد المتصفح ما كيقراش الأسئلة بالصوت.'
      : !Voice.available() ? 'ما لقينا حتى صوت عربي فهاد الجهاز. زيد اللغة العربية فإعدادات الصوت (Text-to-speech) ديال التليفون.'
      : exam ? 'كيتقرا السؤال والأجوبة، ومن بعد كيبدا الوقت.' : 'كيتقرا السؤال والأجوبة.';
    return `
      ${nav('', { backLabel: 'رجوع' })}
      <section class="page">
        <div class="intro-head">
          ${info.badge}
          <h1>${esc(info.title)}</h1>
          <p>${esc(info.text)}</p>
        </div>
        ${section('', group(`
          ${row({ title: 'الأسئلة', value: info.n })}
          ${row({ title: 'الوقت', value: exam ? `${CONFIG.secondsPerQuestion} ثانية للسؤال` : 'بلا وقت' })}
          ${row({ title: 'باش تنجح', value: `${need} من ${info.n}` })}
          ${info.best != null ? row({ title: 'أحسن نتيجة', value: `${info.best} من ${info.n}` }) : ''}
        `))}
        ${section('الطريقة', `<div class="seg lg" role="group" aria-label="الطريقة">
            <button data-act="intro-mode" data-mode="exam" aria-pressed="${exam}">امتحان</button>
            <button data-act="intro-mode" data-mode="train" aria-pressed="${!exam}">تدريب</button>
          </div>`, exam ? 'بحال الامتحان: الوقت كيدوز، والتصحيح فالأخير.' : 'بلا وقت: كتشوف الجواب الصحيح والشرح من بعد كل سؤال.')}
        ${section('', group(row({ title: 'قراءة السؤال بالصوت', tail: switchEl('voice', Voice.on(), 'قراءة السؤال بالصوت', !Voice.available()) })), voiceNote)}
        ${info.lesson ? section('', group(row({ act: 'lesson', id: info.lesson, ic: 'book', color: 'var(--green)', title: 'قرا الدرس ديال هاد النوع' }), 'icons')) : ''}
      </section>
      <div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="begin">ابدا</button></div>`;
  }

  function beginIntro() {
    Store.set('mode', state.mode);
    if (state.kind === 'series') startSeries(state.id, state.mode, true);
    else if (state.kind === 'category') startCategory(state.id, state.mode, true);
    else launchQuiz(state.build.questions, state.mode, { type: 'custom' }, 'امتحان على قدك', true);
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
        <img src="${esc(q.image)}" alt="الصورة ديال السؤال ${num}" data-act="zoom" draggable="false">
        <span class="q-num">${num}</span>
        <button class="zoom-btn" data-act="zoom" aria-label="كبر الصورة">${icon('zoom', 18, 2)}</button>
      </div>`;
  }

  const topicTag = (q) => `<span class="q-topic">${esc(getTopic(q.topic)?.title || '')}</span>`;
  const videoBtn = (q) => (q.youtubeId ? `<a class="btn btn-plain" href="${ytLink(q.youtubeId, q.answerTimeSec)}" target="_blank" rel="noopener">${icon('play', 16, 2)} الشرح فالفيديو</a>` : '');
  const speakerBtn = () => `<button class="nav-icon ${Voice.on() ? '' : 'off'} ${Voice.speaking ? 'speaking' : ''}" id="speaker" data-act="voice-toggle" aria-label="${Voice.on() ? 'وقف الصوت' : 'شغل الصوت'}" ${Voice.available() ? '' : 'hidden'}>${icon(Voice.on() ? 'sound' : 'mute', 24, 1.9)}</button>`;

  function paintSpeaker() {
    const el = document.getElementById('speaker');
    if (!el) return;
    el.outerHTML = speakerBtn();
  }

  function feedbackCard(q, res, { review = false } = {}) {
    const late = res.timedOut && !res.chosen.length;
    const cls = res.ok ? 'ok' : late ? 'time' : 'bad';
    const head = res.ok ? 'جواب صحيح' : late ? 'سالا الوقت' : 'جواب غالط';
    const yours = res.chosen.length ? `نتا: ${res.chosen.join(' و ')} · ` : '';
    return `
      <div class="card feedback ${cls}">
        <div class="feedback-head">${badge(res.ok ? 'check' : late ? 'clock' : 'close')}<div><b>${head}</b><small>${review ? yours : ''}الصحيح: ${q.correct.join(' و ')}</small></div></div>
        <p>${esc(q.explanation)}</p>
        ${videoBtn(q)}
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
      <div class="timer ${state.waiting ? 'wait' : ''}" id="timer" aria-label="الوقت اللي بقا">
        <svg viewBox="0 0 50 50"><circle class="track" cx="25" cy="25" r="21"/><circle class="bar" cx="25" cy="25" r="21" stroke-dasharray="131.9" stroke-dashoffset="0"/></svg>
        <b>${state.timeLeft}</b>
      </div>` : '';

    return `
      <header class="nav quiz-nav solid">
        <div class="nav-side"><button class="nav-icon" data-act="quit" aria-label="خروج">${icon('close', 24, 2.2)}</button></div>
        <div class="q-count">${state.index + 1} من ${total}<small>${exam ? 'امتحان' : 'تدريب'} · ${esc(state.title)}</small></div>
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
          ? `<button class="btn btn-filled btn-block" data-act="next">${state.index < total - 1 ? 'السؤال الجاي' : 'شوف النتيجة'}</button>`
          : `<nav class="keypad">${keys}<button class="btn btn-gray" data-act="clear">تصحيح</button><button class="btn btn-filled" data-act="validate">موافق</button></nav>`}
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

    const [title, text] = score === total ? [`برافو، ${score} على ${total}`, 'جاوبتي صحيح على كاع الأسئلة ديال هاد السلسلة.']
      : pass ? ['نجحتي', `جبتي ${score} من ${total}، وكان خاصك ${need} على الأقل.`]
      : ['ما نجحتيش هاد المرة', `جبتي ${score} من ${total}. كان خاصك ${need} جواب صحيح على الأقل.`];

    const lines = [];
    if (good.length) lines.push(['check', 'var(--green)', `جاوبتي صحيح على كاع الأسئلة ديال ${names(good, 4)}.`]);
    if (bad.length) lines.push(['close', 'var(--red)', `خاصك تراجع ${bad.slice(0, 3).map((t) => `«${t.title}» (${t.ok} من ${t.n})`).join('، ')}.`]);
    if (late) lines.push(['clock', 'var(--orange)', `سالا الوقت ف${nQ(late)} بلا جواب.`]);
    if (!bad.length && !good.length && score < total) lines.push(['check', 'var(--blue)', 'الأخطاء متفرقين على بزاف ديال الأنواع.']);

    const cells = questions.map((q, i) => `<button class="${answers[q.uid]?.ok ? 'ok' : 'bad'}" data-act="review" data-i="${i}" aria-label="السؤال ${i + 1}">${i + 1}</button>`).join('');

    return `
      ${nav('النتيجة', { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">سالي</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>من ${total}</small>` })}
          <h1>${title}</h1>
          <p>${text}</p>
        </div>

        <div class="kpis">
          <div class="kpi green"><b>${score}</b><span>صحيح</span></div>
          <div class="kpi red"><b>${total - score - late}</b><span>غالط</span></div>
          <div class="kpi ${late ? 'orange' : ''}"><b>${late}</b><span>سالا الوقت</span></div>
        </div>

        ${lines.length ? section('الملخص', `<div class="card summary">${lines.map(([ic, c, t]) => `<div class="summary-line"><span class="badge-ico" style="--c:${c}">${icon(ic, 13, 3)}</span><span>${esc(t)}</span></div>`).join('')}</div>`) : ''}

        ${section('حسب النوع', group(topics.map((t) => {
          const v = pct(t.ok / t.n);
          const lvl = t.ok === t.n ? 'top' : v >= pct(CONFIG.passRatio) ? 'good' : v >= 50 ? 'mid' : 'weak';
          return `<div class="row topic-row"><span class="top"><b>${esc(t.title)}</b><span class="val lvl-${lvl}">${t.ok} من ${t.n}</span></span>${meter(v, lvl)}</div>`;
        }).join('')))}

        ${section('راجع الأسئلة', group(`
          ${row({ act: 'review-wrong', title: 'الأسئلة اللي غلطتي فيهم', value: wrong.length, attrs: wrong.length ? '' : 'disabled' })}
          ${row({ act: 'review-all', title: 'كاع الأسئلة', value: total })}
        `), 'كتدوز من سؤال لسؤال بالسحب لليمين ولا لليسار.')}

        <div class="card"><div class="num-grid">${cells}</div></div>

        ${section('التحليل ديالك', group(`
          <button class="row" data-act="profile">
            ${ring(r.value, { size: 'sm', cls: `s-${r.key}` })}
            <span class="row-text"><b>الجاهزية ديالك دابا</b><small>${esc(r.label)} · نقاط القوة ونقاط الضعف فالملف ديالك</small></span>
            <span class="chev">${icon('fwd', 18, 2.4)}</span>
          </button>`))}

        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="restart">عاود السلسلة</button>
          ${wrong.length ? `<button class="btn btn-tinted btn-block" data-act="retry-wrong">عاود غير الأسئلة الغالطين (${wrong.length})</button>` : ''}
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
      ${nav(state.filter === 'wrong' ? 'الأسئلة الغالطين' : 'كاع الأسئلة', { cls: 'solid', backLabel: 'النتيجة' })}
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
          <button class="round-btn" data-act="review-step" data-d="-1" aria-label="السابق" ${pos === 0 ? 'disabled' : ''}>${icon('back', 22, 2.4)}</button>
          <div class="count">${pos + 1} من ${list.length}<small>السؤال ${i + 1} فالسلسلة</small></div>
          <button class="round-btn" data-act="review-step" data-d="1" aria-label="التالي" ${pos === list.length - 1 ? 'disabled' : ''}>${icon('fwd', 22, 2.4)}</button>
        </div>
      </div>`;
  }

  function reviewStep(d) {
    const to = state.pos + d;
    if (state.screen !== 'review' || to < 0 || to >= state.list.length) return false;
    state.pos = to;
    render(d > 0 ? 'step' : 'step-back');
    return true;
  }

  // Swipe: in a right-to-left layout the next card sits on the left, so dragging to the right shows it.
  let drag = null;
  let dragged = false;
  app.addEventListener('pointerdown', (e) => {
    const deck = e.target.closest('#deck');
    if (!deck || state.screen !== 'review' || e.button > 0) return;
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection or image drag with the mouse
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
    drag.dx = edge ? dx / 4 : dx; // resists at the first and last card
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
      const go = () => { if (!moved) { moved = true; reviewStep(dir); } };
      d.deck.animate([now, { transform: `translate3d(${dir * 120}%, 0, 0) rotate(${dir * 6}deg)`, opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).onfinish = go;
      setTimeout(go, 240);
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
      title: esc(l.title), sub: esc(l.summary),
    })).join('');
    const n = read.filter((id) => getLesson(id)).length;
    return `
      ${nav('الدروس', { collapsible: true })}
      <section class="page">
        ${largeTitle('الدروس')}
        ${section('', group(rows, 'icons'), `دروس قصيرة على القواعد ديال كود الطريق. ${n ? `قريتي ${n} من ${LESSONS.length}.` : ''}`)}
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
      ${nav(esc(l.title), { collapsible: true, backLabel: 'الدروس' })}
      <section class="page">
        <div>
          <p class="eyebrow">الدرس ${i + 1} من ${LESSONS.length}</p>
          ${largeTitle(esc(l.title))}
          <div style="margin:0 4px">${fr(l.fr)}</div>
        </div>
        <article class="card lesson-body">${body}</article>
        ${topic ? section('', group(row({ act: 'practice', id: topic.id, ic: 'bolt', color: 'var(--purple)', title: `تدرب على «${esc(topic.title)}»` }), 'icons')) : ''}
        <div class="btn-row">
          <button class="btn btn-gray" data-act="lesson-step" data-id="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'}>السابق</button>
          ${nextL
            ? `<button class="btn btn-filled" data-act="lesson-step" data-id="${esc(nextL.id)}">الدرس الجاي</button>`
            : '<button class="btn btn-filled" data-act="tests">دوز للامتحانات</button>'}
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
        act: 'sign-group', id: g.id, lead: `<span class="sign-svg sm">${list[0]?.svg || ''}</span>`,
        title: esc(g.title), sub: `${list.length} علامة`,
        value: t?.mastery != null ? `<span class="val lvl-${t.level}">${pct(t.mastery)}%</span>` : null,
      });
    }).join('');
    return `
      ${nav('علامات المرور', { collapsible: true })}
      <section class="page">
        ${largeTitle('علامات المرور')}
        ${section('', group(`
          ${row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: 'امتحان العلامات السريع', sub: `${CONFIG.signsQuizLength} علامات، 4 اختيارات لكل وحدة` })}
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--orange)', title: 'سلاسل العلامات', sub: `${SIGN_SERIES.length} سلاسل بالصور ديال الوضعيات` })}
        `, 'icons'))}
        ${section('الأنواع', group(groups, 'icons'))}
      </section>`;
  }

  function viewSignGroup() {
    const g = getGroup(state.id);
    const list = SIGNS.signs.filter((s) => s.group === g.id);
    const items = P.get('items', {});
    return `
      ${nav(esc(g.title), { collapsible: true, backLabel: 'العلامات' })}
      <section class="page">
        <div>${largeTitle(esc(g.title))}<div style="margin:0 4px">${fr(g.fr)}</div></div>
        <div class="callout">${esc(g.rule)}</div>
        <div class="sign-grid">
          ${list.map((s) => {
            const h = items['s:' + s.id];
            const mark = h ? (h.at(-1) ? `<span class="sign-mark ok" aria-label="عرفتيها">${icon('check', 12, 3.4)}</span>` : `<span class="sign-mark bad" aria-label="غلطتي فيها">${icon('close', 12, 3.4)}</span>`) : '';
            return `<button class="sign-cell" data-act="sign" data-id="${esc(s.id)}">${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`;
          }).join('')}
        </div>
        <button class="btn btn-filled btn-block" data-act="practice" data-id="sign:${esc(g.id)}">امتحن راسك فهاد النوع</button>
      </section>`;
  }

  function viewSign() {
    const s = getSign(state.id);
    const g = getGroup(s.group);
    const list = SIGNS.signs.filter((x) => x.group === s.group);
    const i = list.indexOf(s);
    return `
      ${nav(`${i + 1} من ${list.length}`, { cls: 'solid' })}
      <section class="page">
        <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
        <div class="card sign-info">
          <span class="sign-code"><bdi>${esc(s.code)}</bdi></span>
          <h2>${esc(s.name)}</h2>
          ${fr(s.fr)}
          <p>${esc(s.desc)}</p>
        </div>
        <div class="callout"><b>${esc(g.title)}:</b> ${esc(g.rule)}</div>
        <div class="btn-row">
          <button class="btn btn-gray" data-act="sign-step" data-id="${list[i - 1] ? esc(list[i - 1].id) : ''}" ${i > 0 ? '' : 'disabled'}>السابقة</button>
          <button class="btn btn-gray" data-act="sign-step" data-id="${list[i + 1] ? esc(list[i + 1].id) : ''}" ${i < list.length - 1 ? '' : 'disabled'}>الجاية</button>
        </div>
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
        <div class="nav-side"><button class="nav-icon" data-act="back" aria-label="خروج">${icon('close', 24, 2.2)}</button></div>
        <div class="q-count">${state.index + 1} من ${total}<small>امتحان العلامات</small></div>
        <div class="nav-side end"></div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <section class="page">
        <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
        <p class="q-text">شنو كتعني هاد العلامة؟</p>
        <div class="answers">${options}</div>
        ${picked ? `
        <div class="card feedback ${ok ? 'ok' : 'bad'}">
          <div class="feedback-head">${badge(ok ? 'check' : 'close')}<div><b>${ok ? 'جواب صحيح' : esc(s.name)}</b>${ok ? '' : '<small>هادا هو الجواب الصحيح</small>'}</div></div>
          <p>${esc(s.desc)}</p>
        </div>` : ''}
      </section>
      ${picked ? `<div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="next-sign">${state.index < total - 1 ? 'العلامة الجاية' : 'شوف النتيجة'}</button></div>` : ''}`;
  }

  function viewSignsResult() {
    const { score, total } = state;
    const pass = score >= Math.round(total * CONFIG.passRatio);
    const wrong = state.results.filter((r) => !r.ok).map((r) => getSign(r.id));
    const [title, text] = score === total ? ['برافو', `عرفتي ${score} علامات من ${total}.`]
      : pass ? ['مزيان', `عرفتي ${score} من ${total}.`] : ['راجع العلامات', `عرفتي ${score} من ${total}. شوف العلامات اللي غلطتي فيهم.`];
    return `
      ${nav('النتيجة', { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">سالي</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>من ${total}</small>` })}
          <h1>${title}</h1>
          <p>${text}</p>
        </div>
        ${wrong.length ? section('العلامات اللي غلطتي فيهم', `<div class="sign-grid">${wrong.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>`) : ''}
        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="signs-retry">عاود</button>
          <button class="btn btn-tinted btn-block" data-act="profile">التحليل ديالي</button>
        </div>
      </section>`;
  }

  /* ---------------- Mistakes ---------------- */
  function viewMistakes() {
    const { questions, signs } = mistakeQuestions();
    const empty = !questions.length && !signs.length;
    return `
      ${nav('أخطائي', { collapsible: true })}
      <section class="page">
        ${largeTitle('أخطائي')}
        ${empty ? `
          <div class="card empty">
            ${icon('check', 52, 1.6)}
            <b>ما كاين حتى غلط</b>
            <p>الأسئلة اللي غادي تغلط فيهم كيبانو هنا. ملي تجاوب عليهم صحيح، كيتحيدو.</p>
            <button class="btn btn-filled" data-act="tests">دوز سلسلة</button>
          </div>` : `
          <button class="btn btn-filled btn-block" data-act="train-mistakes">راجع الأخطاء (${questions.length + signs.length})</button>`}
        ${questions.length ? section(`الأسئلة (${questions.length})`, group(questions.map((q) => row({
          lead: q.image ? `<img class="thumb" src="${esc(q.image)}" alt="" loading="lazy">` : '',
          title: `<span class="clamp" style="font-size:15px">${esc(q.question)}</span>`, sub: esc(getTopic(q.topic)?.title || ''),
        })).join(''), '')) : ''}
        ${signs.length ? section(`العلامات (${signs.length})`, `<div class="sign-grid">${signs.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>`) : ''}
      </section>`;
  }

  /* ---------------- Settings ---------------- */
  function viewSettings() {
    const theme = Store.get('theme', 'light');
    const me = activeProfile();
    const voiceNote = !Voice.ok ? 'هاد المتصفح ما كيقراش بالصوت.'
      : !Voice.available() ? 'ما لقينا حتى صوت عربي فهاد الجهاز. زيد اللغة العربية فإعدادات الصوت (Text-to-speech) ديال التليفون.'
      : `الصوت: ${esc(Voice.voice.name)}`;
    return `
      ${nav('الإعدادات', { collapsible: true })}
      <section class="page">
        ${largeTitle('الإعدادات')}
        ${section('', group(row({ act: 'profiles', lead: avatarEl(me, 'md'), title: esc(me.name), sub: 'بدل ولا زيد ملف' })))}
        ${section('المظهر', `<div class="seg lg" role="group" aria-label="المظهر">
            ${THEMES.map((t) => `<button data-act="set-theme" data-v="${t}" aria-pressed="${t === theme}">${THEME_LABEL[t]}</button>`).join('')}
          </div>`)}
        ${section('الأسئلة', group(`
          ${row({ title: 'قراءة السؤال بالصوت', tail: switchEl('voice', Voice.on(), 'قراءة السؤال بالصوت', !Voice.available()) })}
          ${row({ title: 'خلط ترتيب الأسئلة', tail: switchEl('shuffle', Store.get('shuffle', false), 'خلط ترتيب الأسئلة') })}
        `), voiceNote)}
        ${section('الحركة', group(row({ title: 'حركة الصفحات', tail: switchEl('motion', fullMotion(), 'حركة الصفحات') })), 'إلا طفيتيها، الصفحات كيتبدلو غير بـfade خفيف.')}
        ${section('', `<details class="group credits">
            <summary class="row"><span class="row-text"><b>مصدر صور العلامات</b><small>العلامات الرسمية ديال المغرب</small></span><span class="chev">${icon('fwd', 18, 2.4)}</span></summary>
            <div class="body">
              <p>الصور من Wikimedia Commons (ملفات «MA road sign»، والعلامات اللي هي نفسها ففرنسا من ملفات «France road sign»)، تحت تراخيص CC BY-SA 3.0 / 4.0 وCC0 والملكية العامة.</p>
              <ul>${SIGNS.signs.map((x) => `<li><a href="${esc(x.credit.url)}" target="_blank" rel="noopener"><bdi>${esc(x.credit.file)}</bdi></a> · <bdi>${esc(x.credit.author || '-')}</bdi> · <bdi>${esc(x.credit.license)}</bdi></li>`).join('')}</ul>
            </div>
          </details>`)}
        ${section('', group(row({ act: 'reset', title: `<span class="text-red">مسح التقدم ديال «${esc(me.name)}»</span>`, chev: false })),
          'هاد التطبيق للتعلم. القواعد الرسمية هي اللي فمدونة السير (القانون 52.05).')}
      </section>`;
  }

  /* ---------------- Lightbox ---------------- */
  function openLightbox(src) {
    if (!src) return;
    const box = document.createElement('div');
    box.className = 'lightbox';
    box.innerHTML = `<img src="${esc(src)}" alt="">`;
    box.addEventListener('click', () => box.remove());
    document.body.appendChild(box);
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
        Voice.say(speechText(currentQ()), () => { if (state.waiting) { state.waiting = false; startTimer(); } });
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
      // navigation
      case 'back': back(); break;
      case 'home': goHome(); break;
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
      case 'new-profile': go({ screen: 'profile-form', draft: { avatar: AVATARS[profiles().length % AVATARS.length].id } }); break;
      case 'edit-profile': { const p = activeProfile(); go({ screen: 'profile-form', draft: { id: p.id, name: p.name, avatar: p.avatar } }); break; }
      case 'pick-color': {
        state.draft.avatar = id;
        app.querySelectorAll('.color-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === id)));
        document.getElementById('avPreview')?.style.setProperty('--c', getAvatar(id).c);
        break;
      }
      case 'save-profile': saveProfileFromForm(); break;
      case 'switch-profile': Store.set('active', id); goHome(); break;
      case 'delete-profile': {
        const p = activeProfile();
        if (confirm(`تمسح الملف ديال «${p.name}» وكاع النتائج ديالو؟ ما يمكنش ترجعو.`)) { deleteProfile(p.id); resetTo(activeProfile() ? { screen: 'home' } : welcome()); }
        break;
      }
      // series: confirm screen, then the quiz
      case 'open-series': go({ screen: 'intro', kind: 'series', id, mode: Store.get('mode', 'exam') }); break;
      case 'category': go({ screen: 'intro', kind: 'category', id, mode: Store.get('mode', 'exam') }); break;
      case 'custom': go({ screen: 'intro', kind: 'custom', build: buildCustom(), mode: Store.get('mode', 'exam') }); break;
      case 'intro-mode': state.mode = el.dataset.mode; render(); break;
      case 'begin': beginIntro(); break;
      case 'voice': setVoice(!Voice.on()); break;
      case 'voice-toggle': setVoice(!Voice.on()); break;
      case 'toggle': toggle(Number(el.dataset.n)); break;
      case 'clear': clearSelection(); break;
      case 'validate': validate(false); break;
      case 'next': next(); break;
      case 'quit': if (confirm('بغيتي تخرج من السلسلة؟ الأجوبة اللي درتي غادي يتسجلو.')) { state.leaving = true; Voice.stop(); back(); } break;
      case 'restart': restartQuiz(); break;
      case 'retry-wrong': {
        const wrong = state.questions.filter((q) => !state.answers[q.uid]?.ok);
        launchQuiz(wrong, 'train', { type: 'retry' }, 'الأسئلة الغالطين', true);
        break;
      }
      // review
      case 'review': { const all = state.questions.map((_, k) => k); go({ ...state, screen: 'review', filter: 'all', list: all, pos: Number(el.dataset.i) }); break; }
      case 'review-all': go({ ...state, screen: 'review', filter: 'all', list: state.questions.map((_, k) => k), pos: 0 }); break;
      case 'review-wrong': {
        const list = state.questions.map((q, k) => (state.answers[q.uid]?.ok ? -1 : k)).filter((k) => k >= 0);
        if (list.length) go({ ...state, screen: 'review', filter: 'wrong', list, pos: 0 });
        break;
      }
      case 'review-step': reviewStep(Number(el.dataset.d)); break;
      case 'zoom': openLightbox(currentImage()); break;
      case 'train-mistakes': {
        const m = mistakeQuestions();
        launchQuiz(shuffle([...m.questions, ...m.signs.map(signQuestion)]), 'train', { type: 'mistakes' }, 'مراجعة الأخطاء');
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
      case 'shuffle': Store.set('shuffle', !Store.get('shuffle', false)); render(); break;
      case 'motion': Store.set('motion', !fullMotion()); applyMotion(); render(); break;
      case 'set-theme': Store.set('theme', el.dataset.v); applyTheme(el.dataset.v); render(); break;
      case 'reset': {
        const p = activeProfile();
        if (confirm(`تمسح النتائج، الأخطاء والدروس المقروءة ديال «${p.name}»؟`)) { Store.removePrefix(`p.${p.id}.`); render(); }
        break;
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    const box = document.querySelector('.lightbox');
    if (box) { if (e.key === 'Escape') box.remove(); return; }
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
    } else if (state.screen === 'review') {
      if (e.key === 'ArrowLeft') { reviewStep(1); e.preventDefault(); }       // right-to-left: left is next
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
