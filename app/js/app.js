/* Permis B: prototype (vanilla JS).
 * Structure kept close to what the Flutter app will need:
 *   DATA    -> data/series.json (window.PERMIS_DATA)       => Flutter: assets + model classes
 *   SIGNS   -> data/signs.js   (window.PERMIS_SIGNS)       => Flutter: svg assets + Sign model
 *   LESSONS -> data/lessons.js (window.PERMIS_LESSONS)     => Flutter: json assets + Lesson model
 *   _t()     -> every text, written in Darija (js/i18n.js)    => Flutter: intl / arb files (ar_MA, ar, zgh)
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
  const INFR = window.PERMIS_INFRACTIONS || null;
  const LIGHTS = window.PERMIS_LIGHTS || null;
  const SG = window.PERMIS_SIGN_GUIDE || { groups: {}, signs: {} };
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

  /* ---------------- Language: Darija, Arabic or Amazigh (js/i18n.js; changing it reloads the page) ---------------- */
  const LANG = window.PERMIS_I18N || { lang: 'dar', langs: {}, info: { dir: 'rtl' }, set() {} };
  const ZGH = LANG.lang === 'zgh';
  const SIDE = LANG.info.dir === 'ltr' ? -1 : 1; // pages, cards and arrow keys move the other way in a left-to-right page
  const COMMA = ZGH ? ', ' : '، ';
  const AND = ZGH ? ' ⴷ ' : ' و ';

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
  // browsers have no Amazigh date names: these are the CLDR ones
  const ZGH_DAYS = 'ⴰⵙⴰⵎⴰⵙ ⴰⵢⵏⴰⵙ ⴰⵙⵉⵏⴰⵙ ⴰⴽⵕⴰⵙ ⴰⴽⵡⴰⵙ ⴰⵙⵉⵎⵡⴰⵙ ⴰⵙⵉⴹⵢⴰⵙ'.split(' ');
  const ZGH_MONTHS = 'ⵉⵏⵏⴰⵢⵔ ⴱⵕⴰⵢⵕ ⵎⴰⵕⵚ ⵉⴱⵔⵉⵔ ⵎⴰⵢⵢⵓ ⵢⵓⵏⵢⵓ ⵢⵓⵍⵢⵓⵣ ⵖⵓⵛⵜ ⵛⵓⵜⴰⵏⴱⵉⵔ ⴽⵜⵓⴱⵔ ⵏⵓⵡⴰⵏⴱⵉⵔ ⴷⵓⵊⴰⵏⴱⵉⵔ'.split(' ');
  const fmtDate = (t) => {
    const d = new Date(t);
    return ZGH ? `${d.getDate()} ${ZGH_MONTHS[d.getMonth()]}` : d.toLocaleDateString('ar-MA', { day: 'numeric', month: 'short' });
  };
  const longDate = () => {
    const d = new Date();
    return ZGH ? `${ZGH_DAYS[d.getDay()]}, ${fmtDate(d)}` : d.toLocaleDateString('ar-MA', { weekday: 'long', day: 'numeric', month: 'long' });
  };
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
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    fire: '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 .8 1.2 1.5 1.8 2.5 2C12 8 11 6 12 3z"/>',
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
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  };
  const icon = (name, size = 22, sw = 2) => `<svg class="ico ico-${name}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const avatarEl = (p, cls = 'md') => `<span class="avatar ${cls}" style="--c:${getAvatar(p?.avatar).c}" aria-hidden="true">${monogram(p?.name)}</span>`;
  const badge = (name, size = 16) => `<span class="badge-ico">${icon(name, size, 2.6)}</span>`;
  const chip = (ic, text) => `<span class="chip">${icon(ic, 15, 2.2)}${text}</span>`;

  /* ---------------- Building blocks (iOS: navigation bar, inset grouped lists) ---------------- */
  // collapsible: the page starts with a large title, the bar shows the small one once it is scrolled away.
  function nav(title, { back = true, backLabel = null, collapsible = false, start = '', end = '', cls = '' } = {}) {
    const label = backLabel ?? _t('رجوع');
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
  const langSeg = () => `<div class="seg lang-seg" role="group" aria-label="${_t('اللغة')}">
    ${Object.entries(LANG.langs).map(([k, l]) => `<button data-act="set-lang" data-v="${k}" lang="${l.html}" dir="${l.dir}" aria-pressed="${k === LANG.lang}">${l.name}</button>`).join('')}</div>`;

  /* ---------------- Theme (light by default) ---------------- */
  const THEMES = ['light', 'dark', 'auto'];
  const themeLabel = (t) => ({ light: _t('فاتح'), dark: _t('داكن'), auto: _t('أوتوماتيك') })[t];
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
  const seriesTitle = (s) => (s.kind === 'signs' ? _t('سلسلة العلامات {0}', s.num) : _t('السلسلة {0}', s.num));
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

  // A good level needs enough questions tried, not one lucky answer.
  // A category never answered is never called weak: it is simply not tested yet.
  const levelWord = (l) => ({
    none: _t('مازال ما تيستيتي راسك'), start: _t('عاد بديتي'), weak: _t('ضعيف'),
    mid: _t('متوسط'), good: _t('مزيان'), top: _t('ممتاز'),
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
    new: _t('ما بديتيش'), start: _t('عاد بديتي'), far: _t('بعيد'), progress: _t('كتقدم'),
    track: _t('فالطريق'), close: _t('قريب'), ready: _t('واجد'),
  })[k];
  const nQ = (n) => (n === 1 ? _t('سؤال واحد') : n === 2 ? _t('جوج أسئلة') : n <= 10 ? _t('{0} أسئلة', n) : _t('{0} سؤال', n));
  const names = (list, n = 2) => list.slice(0, n).map((t) => `«${t.title}»`).join(COMMA);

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
    if (!seen) { key = 'new'; text = _t('دوز أول سلسلة.'); }
    else if (!weak.length && !pending.length && !examsLow) { key = 'ready'; text = _t('تقدر تدوز البيرمي.'); }
    else if (seen < CONFIG.levelFrom) { key = 'start'; text = _t('باقي {0} باش نعرفو النيفو.', nQ(CONFIG.levelFrom - seen)); }
    else if (accuracy < 0.5) { key = 'far'; text = weak.length ? _t('راجع {0}.', names(weak)) : _t('بدا بالدروس.'); }
    else if (accuracy < 0.7) { key = 'progress'; text = weak.length ? _t('ركز على {0}.', names(weak)) : _t('كمل باقي الأنواع.'); }
    else if (value >= 60 && weak.length <= 3) {
      key = 'close';
      text = weak.length ? _t('راجع {0}.', names(weak))
        : pending.length ? _t('كمل {0}.', names(pending))
        : _t('طلع المعدل ديال الامتحانات لـ{0}%.', pct(CONFIG.passRatio));
    } else { key = 'track'; text = weak.length ? _t('راجع {0}.', names(weak)) : _t('كمل باقي الأنواع.'); }

    const needs = [];
    weak.slice(0, 2).forEach((t) => needs.push({ ic: 'target', text: `${t.title} · ${pct(t.mastery)}%`, act: 'practice', id: t.id, btn: _t('تدرب') }));
    if (examsLow) needs.push({ ic: 'clock', text: _t('معدل الامتحانات {0}%', pct(examAvg)), act: 'tests', btn: _t('امتحان') });
    else if (exams.length < 3) needs.push({ ic: 'clock', text: _t('دوز سلسلة بالوقت'), act: 'tests', btn: _t('امتحان') });
    if (read < LESSONS.length) needs.push({ ic: 'book', text: _t('الدروس {0}/{1}', read, LESSONS.length), act: 'lessons', btn: _t('قرا') });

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
      if (!this.ok || ZGH) return; // an Arabic voice cannot read Amazigh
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
    const at = (x) => ({ transform: `translate3d(${x * SIDE}%, 0, 0)`, opacity: 0 });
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
    const x = !fullMotion() ? 0 : (dir === 'step' ? -40 : 40) * SIDE;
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
  const quitText = () => _t('بغيتي تخرج من السلسلة؟');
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
    addHistory({ kind: 'signs', mode: 'quiz', title: _t('امتحان العلامات'), score, total: state.items.length });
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
    'drive-3d': view3d,
    infractions: viewInfractions,
    'inf-sec': viewInfSection,
    lights: viewLights,
    light: viewLight,
    'lights-sim': viewLightsSim,
    'lights-table': viewLightsTable,
    profiles: viewProfiles,
  };

  // kind: 'forward' | 'back' | 'step' | 'step-back' | 'none' (new page, no motion) | 'reveal' | undefined (refresh in place)
  let game = null;
  function render(kind, scrollY = 0) {
    stopTimer();
    game?.destroy(); game = null;
    closeSignPop(true);
    unmount3d();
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
    if (state.screen === 'drive-3d') mount3d();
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
    <div class="legend"><span><i style="--c:var(--green)"></i>${_t('نجحتي')}</span><span><i style="--c:var(--red)"></i>${_t('ما نجحتيش')}</span><span><i class="dot" style="--c:var(--tint)"></i>${_t('تدريب')}</span></div>`;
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
            <p>${_t('تعلم الكود وجوز البيرمي')}</p>
          </div>
          <div class="features">
            <div class="feature"><span class="f-ico" style="--c:var(--tint)">${icon('tests', 24, 2)}</span><div><b>${QBANK.length} ${_t('سؤال')} · ${SERIES.length} ${_t('سلسلة')}</b><span>${_t('40 سؤال، بالوقت والصوت')}</span></div></div>
            <div class="feature"><span class="f-ico" style="--c:var(--gold)">${icon('chart', 24, 2)}</span><div><b>${_t('النيفو ديالك')}</b><span>${_t('نقاط القوة ونقاط الضعف')}</span></div></div>
            <div class="feature"><span class="f-ico" style="--c:var(--terracotta)">${icon('phone', 24, 2)}</span><div><b>${_t('بلا انترنيت')}</b><span>${_t('كلشي كيبقى فالتليفون')}</span></div></div>
          </div>
          <div class="onb-foot">
            <button class="btn btn-filled btn-block" data-act="welcome-next">${_t('متابعة')}</button>
          </div>
        </section>`;
    }
    return `
      ${nav('')}
      <section class="onb" style="padding-top:8px">
        <div class="onb-hero">
          <div class="monogram-preview"><span class="avatar xl" id="avPreview" style="--c:${getAvatar(d.avatar).c}">${monogram(d.name || '؟')}</span></div>
          <h1>${_t('شنو سميتك؟')}</h1>
        </div>
        ${nameAndColor(d)}
        <div class="onb-foot">
          <button class="btn btn-filled btn-block" data-act="save-profile">${_t('ابدا')}</button>
        </div>
      </section>`;
  }

  function nameAndColor(d) {
    return `
      <div class="group"><input id="pName" class="field-input" type="text" maxlength="20" autocomplete="off" enterkeyhint="done" placeholder="${_t('السمية')}" aria-label="${_t('السمية')}" value="${esc(d.name || '')}"></div>
      <p class="field-error" id="pErr" hidden>${_t('كتب السمية ديالك')}</p>
      <h2 class="section-header" style="margin-top:22px">${_t('اللون')}</h2>
      <div class="group color-grid" role="radiogroup" aria-label="${_t('اللون')}">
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
        title: _t('الامتحانات'), ic: 'tests', sub: `${SERIES.length + SIGN_SERIES.length} ${_t('سلسلة')}`,
        cards: [
          { act: 'tests', ic: 'tests', c: '#0e6b4a', title: _t('السلاسل'), value: SERIES.length, wide: true },
          { act: 'sign-series', ic: 'sign', c: '#1b8a8f', title: _t('سلاسل العلامات'), value: SIGN_SERIES.length },
          { act: 'custom', ic: 'target', c: '#cf6a43', title: _t('امتحان على قدك'), value: r.weak.length || '' },
        ],
      },
      learn: {
        title: _t('التعلم'), ic: 'book', sub: `${r.read}/${LESSONS.length} ${_t('دروس')}`,
        cards: [
          { act: 'rules', ic: 'bulb', c: '#c98a12', title: _t('القواعد الذهبية'), value: RULES.reduce((n, d) => n + d.cards.length, 0), wide: true },
          { act: 'lessons', ic: 'book', c: '#0e6b4a', title: _t('الدروس'), value: `${r.read}/${LESSONS.length}` },
          { act: 'signs', ic: 'sign', c: '#d94449', title: _t('علامات المرور'), value: SIGNS.signs.length },
          LIGHTS && { act: 'lights', ic: 'bulb', c: '#3e5ba8', title: _t('الأضواء'), value: LIGHTS.lights.length },
          INFR && { act: 'infractions', ic: 'gavel', c: '#7b2cbf', title: _t('المخالفات والعقوبات') },
          { act: 'signs-quiz', ic: 'bolt', c: '#8e5bd0', title: _t('امتحان سريع'), value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : '', wide: true },
        ],
      },
      drive: {
        title: _t('السوق'), ic: 'car', sub: `${driveStars()}/${(DRIVE3D().length + DRIVE_LEVELS().length) * 3} ★`,
        groups: [
          { cards: [{ act: 'drive-3d', id: 'city', ic: 'globe', c: '#0e6b4a', title: _t('سوق فالمدينة'), value: '3D', wide: true }],
            note: _t('مدينة صغيرة فيها الضو، قف، ممنوع التوقف، المدرسة، السبيطار، الموقع السياحي… إلا درتي شي غلطة كنشرحو ليك العلامة. وتقدر تقلب على أي علامة فالخريطة.') },
          { title: _t('مناورات الامتحان'), cards: DRIVE3D().map((lv, i) => ({ act: 'drive-3d', ...lv, value: '★'.repeat(P.get('drive.best', {})[lv.id] || 0), wide: i === 0 })),
            note: _t('على البيسي: ← → الفولان · ↑ الغاز · ↓ الفران · R لور · P فران اليد · Q / E الإشارات · C الكاميرا') },
          { title: _t('ألعاب صغيرة'), cards: DRIVE_LEVELS().map((lv, i) => ({ act: 'drive', id: lv.id, ic: lv.ic, c: lv.c, title: lv.title, value: '★'.repeat(P.get('drive.mini', {})[lv.id] || 0), wide: i === 0 })) },
        ],
      },
      me: {
        title: _t('ديالي'), ic: 'user', sub: mistakes ? `${mistakes} ${_t('غلط')}` : r.label,
        cards: [
          { act: 'profile', ic: 'chart', c: '#cf6a43', title: _t('التحليل ديالي'), value: `${r.value}%`, wide: true },
          { act: 'mistakes', ic: 'redo', c: '#3e5ba8', title: _t('أخطائي'), value: mistakes || '' },
          { act: 'profiles', ic: 'users', c: '#1b8a8f', title: _t('الملفات'), value: profiles().length },
        ],
      },
    };
  }

  function viewHome() {
    const me = activeProfile();
    const r = readiness();
    const nx = nextSeries();
    const nxBest = P.get(`stats.${nx.id}.exam`, null)?.best;
    const date = longDate();
    const H = hubs();

    return `
      ${nav(_t('الرئيسية'), {
        collapsible: true, back: false,
        start: `<button class="nav-icon" data-act="profile" aria-label="${_t('الملف ديالي')}">${avatarEl(me, 'sm')}</button>`,
        end: `<button class="nav-icon" data-act="settings" aria-label="${_t('الإعدادات')}">${icon('gear', 24, 1.8)}</button>`,
      })}
      <section class="page">
        <div>
          <p class="eyebrow">${esc(date)}</p>
          ${largeTitle(_t('مرحبا، {0}', esc(me.name)))}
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
            <div class="grow"><span class="t">${_t('السلسلة الجاية')}</span><h2>${esc(seriesTitle(nx))}</h2></div>
          </div>
          <div class="chips">${chip('list', `${CONFIG.examSize}`)}${chip('clock', `${CONFIG.secondsPerQuestion} ${_t('ث')}`)}${chip('flag', `${Math.round(CONFIG.examSize * CONFIG.passRatio)}/${CONFIG.examSize}`)}${nxBest != null ? chip('trophy', `${nxBest}/${nx.qs.length}`) : ''}</div>
          <button class="btn btn-gold btn-block" data-act="open-series" data-id="${esc(nx.id)}">${icon('play', 18, 2.2)} ${nxBest != null ? _t('عاود') : _t('ابدا')}</button>
        </div>

        ${ruleOfDay()}

        <button class="card ready-card s-${r.key}" data-act="profile">
          ${ring(r.value, { size: 'sm' })}
          <span class="grow">
            <span class="ready-top"><b>${_t('الجاهزية')}</b>${statusPill(r)}</span>
            <p>${esc(r.text)}</p>
          </span>
          <span class="chev">${icon('fwd', 18, 2.4)}</span>
        </button>
      </section>`;
  }

  // A door: big colored cards, the first one across the whole width. It can have several titled groups.
  const hubCards = (cards) => `
    <div class="hub-grid">
      ${cards.filter(Boolean).map((c) => `
        <button class="hub-card ${c.wide ? 'wide' : ''}" style="--c:${c.c}" data-act="${c.act}" ${c.id ? `data-id="${c.id}"` : ''}>
          <span class="hub-ico">${icon(c.ic, 24, 2)}</span>
          <span class="hub-bg" aria-hidden="true">${icon(c.ic, 120, 1.4)}</span>
          <b>${c.title}</b>
          ${c.value !== '' && c.value != null ? `<span class="hub-val"><bdi>${c.value}</bdi></span>` : ''}
        </button>`).join('')}
    </div>`;
  function viewHub() {
    const h = hubs()[state.id];
    return `
      ${nav(h.title, { collapsible: true })}
      <section class="page">
        ${largeTitle(h.title)}
        ${h.groups ? h.groups.map((g) => section(g.title || '', hubCards(g.cards), g.note || '')).join('') : hubCards(h.cards)}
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
        <span class="grow"><small>${_t('قاعدة اليوم')} · ${esc(d.title)}</small><b>${esc(c.title)}</b><span>${esc(c.rule)}</span></span>
      </button>`;
  }

  function viewRules() {
    return `
      ${nav(_t('القواعد الذهبية'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('القواعد الذهبية'))}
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
          ${c.trick ? `<div class="rule-trick">${icon('bulb', 20, 2)}<span><b>${_t('حيلة')}</b>${esc(c.trick)}</span></div>` : ''}
        </div>
      </section>
      <div class="bottom-bar">
        <div class="pager">
          <button class="round-btn" data-act="review-step" data-d="-1" aria-label="${_t('اللي قبل')}" ${pos === 0 ? 'disabled' : ''}>${icon('back', 22, 2.4)}</button>
          <div class="dots">${list.map((_, k) => `<i class="${k === pos ? 'on' : ''}"></i>`).join('')}</div>
          <button class="round-btn" data-act="review-step" data-d="1" aria-label="${_t('اللي من بعد')}" ${pos === list.length - 1 ? 'disabled' : ''}>${icon('fwd', 22, 2.4)}</button>
        </div>
      </div>`;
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
    return `<button class="btn btn-filled btn-block" data-act="practice" data-id="infractions">${_t('{0} تدرب على {1} سؤال فالمخالفات', icon('bolt', 18), nQ)}</button>`;
  };

  function viewInfractions() {
    const secs = infSections();
    return `
      ${nav(_t('المخالفات والعقوبات'))}
      <section class="page tight inf">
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
      ${nav(x.title)}
      <section class="page tight inf">
        <div class="step-head" style="--c:${x.c}">
          <span class="inf-card-ic">${icon(x.ic, 22)}</span>
          <div class="grow"><small>${_t('القسم {0} من {1}', i + 1, secs.length)}</small><b>${x.sub}</b></div>
        </div>
        <div class="step-dots" aria-hidden="true">${secs.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('')}</div>
        <section class="card inf-sec">${x.body}</section>
        ${next ? '' : infPractice()}
        <div class="btn-row">
          <button class="btn btn-gray" data-act="inf-step" data-id="${prev ? prev.id : ''}" ${prev ? '' : 'disabled'}>${_t('→ السابق')}</button>
          ${next ? `<button class="btn btn-filled" data-act="inf-step" data-id="${next.id}">${next.title} ←</button>`
                 : `<button class="btn btn-filled" data-act="infractions-home">${_t('رجع للمواضيع')}</button>`}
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
    return `<button class="btn btn-filled btn-block" data-act="practice" data-id="lights">${_t('{0} تدرب على {1} سؤال فالأضواء', icon('bolt', 18), n)}</button>`;
  };

  function viewLights() {
    const L = LIGHTS;
    return `
      ${nav(_t('الأضواء'))}
      <section class="page tight lights">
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
        <button class="btn btn-gray btn-block" data-act="lights-table">${_t('{0} الجدول الكامل: الأضواء × الحالات', icon('tests', 18))}</button>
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
      ${nav(esc(l.title))}
      <section class="page tight lights">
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
        <div class="btn-row">
          <button class="btn btn-gray" data-act="light-step" data-id="${prev ? prev.id : ''}" ${prev ? '' : 'disabled'}>${_t('→ السابق')}</button>
          ${next ? `<button class="btn btn-filled" data-act="light-step" data-id="${next.id}">${esc(next.title)} ←</button>`
                 : `<button class="btn btn-filled" data-act="lights-sim">${_t('جرب الحالات ←')}</button>`}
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
      ${nav(_t('جرب الأضواء'))}
      <nav class="lg-sits" aria-label="${_t('الحالات')}">${S.map((s) => `
        <button class="lg-chip ${s === sit ? 'on' : ''}" data-act="sit" data-id="${s.id}" aria-pressed="${s === sit}">${s.ic} ${esc(s.title)}</button>`).join('')}
      </nav>
      <section class="page tight lights">
        <figure class="lg-scene">${lightScene(sit)}<figcaption>${sit.ic} ${esc(sit.title)}</figcaption></figure>
        <div class="callout info">${esc(sit.note)}</div>
        <div class="lg-panel">${items.map((l) => { const u = sit.use[l.id] || ''; return `
          <button class="lg-item u-${u || 'none'}" data-act="light" data-id="${l.id}">
            <span class="dash">${lightSymbol(l.id, 30)}</span>
            <span class="grow">${esc(l.title)}</span>
            <span class="lg-use">${u === 'yes' ? icon('check', 14) : u === 'no' ? icon('close', 14) : ''} ${USE_LABEL[u]}</span>
          </button>`; }).join('')}
        </div>
        <div class="btn-row">
          <button class="btn btn-gray" data-act="sit" data-id="${S[i - 1]?.id || ''}" ${i > 0 ? '' : 'disabled'}>${_t('→ السابقة')}</button>
          <button class="btn btn-filled" data-act="sit" data-id="${S[i + 1]?.id || ''}" ${i < S.length - 1 ? '' : 'disabled'}>${_t('الحالة الجاية ←')}</button>
        </div>
      </section>`;
  }

  function viewLightsTable() {
    const L = LIGHTS.lights;
    const cell = (u) => u ? `<td class="u-${u}" title="${USE_LABEL[u]}">${u === 'yes' ? '✓' : u === 'no' ? '✗' : '~'}</td>` : '<td></td>';
    return `
      ${nav(_t('جدول الأضواء'))}
      <section class="page tight lights">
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



  /* ---------------- Driving in 3D: manoeuvres + city (js/drive/*, three.js from a CDN, loaded on open) ---------------- */
  const DRIVE3D = () => [
    { id: 'creneau', ic: 'car', c: '#3e5ba8', title: _t('التوقف بين جوج طوموبيلات') },
    { id: 'bataille', ic: 'flag', c: '#1b8a8f', title: _t('التوقف فبلاصة (لور)') },
    { id: 'reverse', ic: 'redo', c: '#8e5bd0', title: _t('المارشاريير') },
    { id: 'hill', ic: 'motion', c: '#cf6a43', title: _t('الطلعة') },
    { id: 'circuit', ic: 'target', c: '#c98a12', title: _t('الدورة') },
  ];

  function view3d() {
    return `<div class="drive-stage" id="driveStage"><div class="drv-loading"><span class="drv-spin"></span><b>${_t('كيتوجد الطريق…')}</b></div></div>`;
  }

  let driveWorld = null;
  function mount3d() {
    const stage = document.getElementById('driveStage');
    const id = state.id;
    document.body.classList.add('drv-open');
    import('./drive/index.js?v=40')
      .then((mod) => mod.start(stage, {
        id, signs: SIGNS, guide: window.PERMIS_SIGN_GUIDE,
        onExit: () => back(),
        onResult: (lid, n) => { const b = P.get('drive.best', {}); b[lid] = Math.max(b[lid] || 0, n); P.set('drive.best', b); },
      }))
      .then((w) => { if (state.screen === 'drive-3d' && document.getElementById('driveStage') === stage) driveWorld = w; else w.destroy(); })
      .catch((e) => {
        console.error(e);
        stage.innerHTML = `<div class="drv-loading"><b>${_t('ما قدرناش نحلو الـ 3D')}</b><small>${_t('خاصك الأنترنت فالمرة الأولى، ولا التيليفون ما كيدعمش WebGL.')}</small>
          <button class="btn btn-filled" data-act="back">${_t('رجع')}</button></div>`;
      });
  }
  function unmount3d() {
    if (driveWorld) { driveWorld.destroy(); driveWorld = null; }
    document.body.classList.remove('drv-open');
  }

  /* ---------------- السوق: small games for the practical test (js/drive.js) ---------------- */
  const DRIVE_LEVELS = () => [
    { id: 'creneau', ic: 'car', c: '#3e5ba8', title: _t('الكرينو'), goal: _t('دخل باللور بين جوج طوموبيلات.') },
    { id: 'bay', ic: 'flag', c: '#1b8a8f', title: _t('البلاصة باللور'), goal: _t('دخل باللور للبلاصة الخاوية.') },
    { id: 'hill', ic: 'motion', c: '#cf6a43', title: _t('الطلعة'), goal: _t('طلع بلا ما تطفا ولا ترجع اللور.') },
  ];
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const driveStars = () => sum(P.get('drive.best', {})) + sum(P.get('drive.mini', {})); // 3D levels + mini-games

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
      icon,
      onWin(stars) {
        const best = P.get('drive.mini', {});
        if ((best[state.id] || 0) < stars) { best[state.id] = stars; P.set('drive.mini', best); }
      },
      next: levels[i + 1] ? () => go({ screen: 'drive-play', id: levels[i + 1].id }, true) : null,
    });
  }

  /* ---------------- Profile: create / edit ---------------- */
  function viewProfileForm() {
    const d = state.draft;
    return `
      ${nav(d.id ? _t('تعديل الملف') : _t('ملف جديد'), { end: `<button class="nav-back" data-act="save-profile" style="font-weight:600">${_t('حفظ')}</button>` })}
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
        act: 'switch-profile', id: p.id, lead: avatarEl(p, 'md'), title: esc(p.name), sub: `${_t('المستوى')} ${level(xp).n} · ${xp}`,
        chev: p.id !== active, tail: p.id === active ? `<span style="color:var(--tint);display:flex">${icon('check', 20, 2.6)}</span>` : '',
      });
    }).join('');
    return `
      ${nav(_t('الملفات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('الملفات'))}
        ${group(rows + row({ act: 'new-profile', title: `<span style="color:var(--tint)">${_t('ملف جديد')}</span>`, lead: `<span class="avatar md" style="--c:var(--fill);color:var(--tint)">${icon('plus', 20, 2.4)}</span>`, chev: false }))}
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
      </div>` : `<div class="empty-mini">${icon('chart', 28, 1.8)}<span>${_t('مازال ما دوزتي حتى سلسلة بالوقت')}</span></div>`;

    const list = (items) => group(items.map(topicRow).join(''));
    const strong = r.good.slice().sort((a, b) => b.mastery - a.mastery);
    const weak = r.weak;
    const head = (ic, c, t, n) => `<span class="sh">${`<span class="sh-ico" style="--c:${c}">${icon(ic, 14, 2.6)}</span>`}${t}${n != null ? ` <em>${n}</em>` : ''}</span>`;

    return `
      ${nav(esc(me.name), { collapsible: true, end: `<button class="nav-back" data-act="edit-profile">${_t('تعديل')}</button>` })}
      <section class="page">
        <div class="profile-head">
          ${avatarEl(me, 'xl')}
          <h1>${esc(me.name)}</h1>
          <div class="chips center">${chip('star', `${_t('المستوى')} ${lv.n}`)}${chip('bolt', `${xp}`)}${chip('flame', `${streak()} ${_t('يوم')}`)}</div>
        </div>

        <div class="card s-${r.key}">
          <div class="readiness">
            ${ring(r.value, { size: 'lg' })}
            <div class="grow">
              <span class="t">${_t('الجاهزية للامتحان')}</span>
              ${statusPill(r)}
              <p>${esc(r.text)}</p>
            </div>
          </div>
          <div class="tally" role="list">
            ${[['lvl-top', _t('مزيان'), r.good.length], ['lvl-mid', _t('متوسط'), weak.filter((t) => t.level === 'mid').length],
              ['lvl-weak', _t('ضعيف'), weak.filter((t) => t.level === 'weak').length], ['lvl-none', _t('ما تيستيتيش'), r.pending.length]]
              .map(([c, w, n]) => `<span role="listitem" class="${c}${n ? '' : ' zero'}"><b>${n}</b>${w}</span>`).join('')}
          </div>
        </div>

        ${r.needs.length ? section(_t('دابا'), group(r.needs.slice(0, 3).map((n) => row({
          ic: n.ic, color: 'var(--tint)', title: `<span style="font-size:15px">${esc(n.text)}</span>`,
          tail: `<button class="btn btn-tinted btn-sm" data-act="${n.act}" ${n.id ? `data-id="${esc(n.id)}"` : ''}>${n.btn}</button>`, chev: false,
        })).join(''), 'icons')) : ''}

        ${section(head('check', 'var(--green)', _t('نقاط القوة'), strong.length), strong.length ? list(strong) : `<p class="note">${_t('مازال بكري باش نحكمو')}</p>`)}
        ${section(head('close', 'var(--red)', _t('نقاط الضعف'), weak.length), weak.length ? list(weak) : `<p class="note">${r.seen ? _t('ما كاين حتى نوع ضعيف') : _t('جاوب على شي أسئلة')}</p>`)}
        ${r.started.length ? section(head('clock', 'var(--gold)', _t('عاد بديتي'), r.started.length), list(r.started.slice().sort(byNeed))) : ''}
        ${r.untested.length ? section(head('info', 'var(--gray)', _t('مازال ما تيستيتي راسك فيهم'), r.untested.length), list(r.untested),
          _t('هادو ماشي نقاط ضعف.')) : ''}

        ${section(head('chart', 'var(--teal)', _t('الامتحانات بالوقت')), `<div class="card">${chart}</div>`)}

        <div class="kpis">
          <div class="kpi">${icon('clock', 18, 2)}<b>${r.exams.length}</b><span>${_t('امتحانات')}</span></div>
          <div class="kpi green">${icon('trophy', 18, 2)}<b>${passed}</b><span>${_t('نجحتي')}</span></div>
          <div class="kpi">${icon('target', 18, 2)}<b>${answered ? pct(correct / answered) + '%' : '-'}</b><span>${_t('صحيح')}</span></div>
        </div>

        ${group(`
          ${row({ act: 'custom', ic: 'target', color: 'var(--terracotta)', title: _t('امتحان على قدك') })}
          ${row({ act: 'profiles', ic: 'users', color: 'var(--indigo)', title: _t('بدل الملف') })}
          ${row({ act: 'delete-profile', ic: 'trash', color: 'var(--red)', title: `<span class="text-red">${_t('مسح الملف')}</span>`, chev: false })}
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
      ${nav(_t('السلاسل'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('السلاسل'))}
        <div class="chips">${chip('list', `${CONFIG.examSize} ${_t('سؤال')}`)}${chip('flag', `${Math.round(CONFIG.examSize * CONFIG.passRatio)}/${CONFIG.examSize} ${_t('باش تنجح')}`)}${chip('clock', `${CONFIG.secondsPerQuestion} ${_t('ث')}`)}</div>
        ${section('', seriesGrid(SERIES))}
        ${group(`
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--gold)', title: _t('سلاسل العلامات'), value: SIGN_SERIES.length })}
          ${row({ act: 'custom', ic: 'target', color: 'var(--terracotta)', title: _t('امتحان على قدك') })}
        `, 'icons')}
        ${section(_t('حسب النوع'), group(cats))}
      </section>`;
  }

  function viewSignSeries() {
    const signsBest = P.get('signs.best', null);
    return `
      ${nav(_t('سلاسل العلامات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('سلاسل العلامات'))}
        <div class="chips">${chip('sign', _t('العلامات والوضعيات'))}${chip('photo', _t('بالصور'))}${chip('list', `${CONFIG.examSize}`)}</div>
        ${section('', seriesGrid(SIGN_SERIES))}
        ${group(row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: _t('امتحان العلامات السريع'), value: signsBest != null ? `${signsBest}/${CONFIG.signsQuizLength}` : null }), 'icons')}
      </section>`;
  }

  /* ---------------- Intro: confirm before a series starts ---------------- */
  function introInfo() {
    if (state.kind === 'series') {
      const s = getSeries(state.id);
      const ex = P.get(`stats.${s.id}.exam`, null);
      return {
        title: seriesTitle(s), badge: `<span class="intro-badge" style="--c:${s.kind === 'signs' ? 'var(--gold)' : 'var(--tint)'}">${s.num}</span>`,
        tags: s.kind === 'signs' ? [chip('sign', _t('العلامات والوضعيات'))] : [chip('list', `${new Set(s.qs.map((q) => q.topic)).size} ${_t('أنواع')}`)],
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
      title: _t('امتحان على قدك'), badge: `<span class="intro-badge" style="--c:var(--terracotta)">${icon('target', 38, 2)}</span>`,
      tags: [wrong ? chip('redo', `${wrong} ${_t('غلطتي فيهم')}`) : '', fresh ? chip('star', `${fresh} ${_t('جداد')}`) : ''].filter(Boolean),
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
          ${row({ ic: 'list', color: 'var(--tint)', title: _t('الأسئلة'), value: info.n })}
          ${row({ ic: 'clock', color: 'var(--gold)', title: _t('الوقت'), value: exam ? `${CONFIG.secondsPerQuestion} ${_t('ثانية')}` : '-' })}
          ${row({ ic: 'flag', color: 'var(--terracotta)', title: _t('باش تنجح'), value: `${need}/${info.n}` })}
          ${info.best != null ? row({ ic: 'trophy', color: 'var(--green)', title: _t('أحسن نتيجة'), value: `${info.best}/${info.n}` }) : ''}
        `, 'icons')}
        <div class="seg lg" role="group">
          <button data-act="intro-mode" data-mode="exam" aria-pressed="${exam}">${icon('clock', 16, 2.2)} ${_t('امتحان')}</button>
          <button data-act="intro-mode" data-mode="train" aria-pressed="${!exam}">${icon('book', 16, 2.2)} ${_t('تدريب')}</button>
        </div>
        ${section('', group(row({ ic: Voice.on() ? 'sound' : 'mute', color: 'var(--indigo)', title: _t('الصوت'), tail: switchEl('voice', Voice.on(), _t('الصوت'), noVoice) }), 'icons'),
          noVoice ? _t('ما كاينش صوت لهاد اللغة فهاد الجهاز.') : '')}
        ${info.lesson ? group(row({ act: 'lesson', id: info.lesson, ic: 'book', color: 'var(--teal)', title: _t('الدرس') }), 'icons') : ''}
      </section>
      <div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="begin">${icon('play', 18, 2.2)} ${_t('ابدا')}</button></div>`;
  }

  function beginIntro() {
    Store.set('mode', state.mode);
    if (state.kind === 'series') startSeries(state.id, state.mode, true);
    else if (state.kind === 'category') startCategory(state.id, state.mode, true);
    else launchQuiz(state.build.questions, state.mode, { type: 'custom' }, _t('امتحان على قدك'), true);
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
    if (q.signIds?.length) { // our own sign questions: the official sign image(s) instead of a photo
      const svgs = q.signIds.map(getSign).filter(Boolean);
      return `<div class="sign-hero${svgs.length > 1 ? ' multi' : ''}">${svgs.map((g) => `<span class="sign-svg">${g.svg}</span>`).join('')}</div>`;
    }
    if (!q.image) return '';
    return `
      <div class="q-media">
        <img src="${esc(q.image)}" alt="${num}" data-act="zoom" draggable="false" decoding="async">
        <span class="q-num">${num}</span>
        <button class="zoom-btn" data-act="zoom" aria-label="${_t('كبر')}">${icon('zoom', 18, 2)}</button>
      </div>
      ${q.placeholder && q.photo ? `<p class="photo-brief">${_t('<b>📷 صورة مؤقتة:</b> {0}', esc(q.photo))}</p>` : ''}`;
  }

  const topicTag = (q) => `<span class="q-topic">${esc(getTopic(q.topic)?.title || '')}</span>`;
  const speakerBtn = () => `<button class="nav-icon ${Voice.on() ? '' : 'off'} ${Voice.speaking ? 'speaking' : ''}" id="speaker" data-act="voice-toggle" aria-label="${_t('الصوت')}" ${Voice.available() ? '' : 'hidden'}>${icon(Voice.on() ? 'sound' : 'mute', 24, 1.9)}</button>`;

  function paintSpeaker() {
    const el = document.getElementById('speaker');
    if (el) el.outerHTML = speakerBtn();
  }

  function feedbackCard(q, res, { review = false } = {}) {
    const deck = !res.ok && deckFor(q.topic);
    const late = res.timedOut && !res.chosen.length;
    const cls = res.ok ? 'ok' : late ? 'time' : 'bad';
    const head = res.ok ? _t('صحيح') : late ? _t('سالا الوقت') : _t('غالط');
    const yours = review && res.chosen.length ? `${_t('نتا')}: ${res.chosen.join(AND)} · ` : '';
    return `
      <div class="card feedback ${cls}">
        <div class="feedback-head">${badge(res.ok ? 'check' : late ? 'clock' : 'close')}<div><b>${head}</b><small>${yours}${_t('الصحيح')}: ${q.correct.join(AND)}</small></div></div>
        ${q.explanation ? `<p>${esc(q.explanation)}</p>` : ''}
        ${deck ? `<button class="btn btn-tinted btn-sm rule-link" data-act="rule-deck" data-id="${deck.id}">${icon('bulb', 16, 2.2)} ${_t('القاعدة الذهبية')}</button>` : ''}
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
        <div class="nav-side"><button class="nav-icon" data-act="quit" aria-label="${_t('خروج')}">${icon('close', 24, 2.2)}</button></div>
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
          ? `<button class="btn btn-filled btn-block" data-act="next">${state.index < total - 1 ? _t('الجاي') : _t('النتيجة')} ${icon('fwd', 18, 2.4)}</button>`
          : `<nav class="keypad">${keys}<button class="btn btn-gray" data-act="clear">${_t('تصحيح')}</button><button class="btn btn-filled" data-act="validate">${_t('موافق')}</button></nav>`}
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

    const title = score === total ? _t('برافو') : pass ? _t('نجحتي') : _t('ما نجحتيش');
    const sub = score === total ? _t('كاع الأجوبة صحاح') : _t('خاصك {0}/{1}', need, total);

    const lines = [];
    if (good.length) lines.push(['check', 'var(--green)', names(good, 4)]);
    if (bad.length) lines.push(['close', 'var(--red)', bad.slice(0, 3).map((t) => `${t.title} ${t.ok}/${t.n}`).join(COMMA)]);
    if (late) lines.push(['clock', 'var(--orange)', _t('سالا الوقت ف{0}', nQ(late))]);

    const cells = questions.map((q, i) => `<button class="${answers[q.uid]?.ok ? 'ok' : 'bad'}" data-act="review" data-i="${i}" aria-label="${i + 1}">${i + 1}</button>`).join('');

    return `
      ${nav(_t('النتيجة'), { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">${_t('سالي')}</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'} ${score === total ? 'perfect' : ''}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>/ ${total}</small>` })}
          <h1>${title}</h1>
          <p>${sub}</p>
        </div>

        <div class="kpis">
          <div class="kpi green">${icon('check', 18, 2.6)}<b>${score}</b><span>${_t('صحيح')}</span></div>
          <div class="kpi red">${icon('close', 18, 2.6)}<b>${total - score - late}</b><span>${_t('غالط')}</span></div>
          <div class="kpi ${late ? 'orange' : ''}">${icon('clock', 18, 2.2)}<b>${late}</b><span>${_t('سالا الوقت')}</span></div>
        </div>

        ${lines.length ? `<div class="card summary">${lines.map(([ic, c, t]) => `<div class="summary-line"><span class="badge-ico" style="--c:${c}">${icon(ic, 13, 3)}</span><span>${esc(t)}</span></div>`).join('')}</div>` : ''}

        ${section(_t('حسب النوع'), group(topics.map((t) => {
          const v = pct(t.ok / t.n);
          const lvl = t.ok === t.n ? 'top' : v >= pct(CONFIG.passRatio) ? 'good' : v >= 50 ? 'mid' : 'weak';
          return `<div class="row topic-row"><span class="top"><b>${esc(t.title)}</b><span class="val lvl-${lvl}">${t.ok}/${t.n}</span></span>${meter(v, lvl)}</div>`;
        }).join('')))}

        ${section(_t('راجع'), group(`
          ${row({ act: 'review-wrong', ic: 'close', color: 'var(--red)', title: _t('الغالطين'), value: wrong.length, attrs: wrong.length ? '' : 'disabled' })}
          ${row({ act: 'review-all', ic: 'list', color: 'var(--tint)', title: _t('كاع الأسئلة'), value: total })}
        `, 'icons'))}

        <div class="card"><div class="num-grid">${cells}</div></div>

        ${group(`
          <button class="row" data-act="profile">
            ${ring(r.value, { size: 'sm', cls: `s-${r.key}` })}
            <span class="row-text"><b>${_t('التحليل ديالي')}</b><small>${esc(r.label)}</small></span>
            <span class="chev">${icon('fwd', 18, 2.4)}</span>
          </button>`)}

        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="restart">${icon('redo', 18, 2.2)} ${_t('عاود')}</button>
          ${wrong.length ? `<button class="btn btn-tinted btn-block" data-act="retry-wrong">${_t('عاود الغالطين')} (${wrong.length})</button>` : ''}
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
      ${nav(state.filter === 'wrong' ? _t('الغالطين') : _t('كاع الأسئلة'), { cls: 'solid', backLabel: _t('النتيجة') })}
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
          <button class="round-btn" data-act="review-step" data-d="-1" aria-label="${_t('اللي قبل')}" ${pos === 0 ? 'disabled' : ''}>${icon('back', 22, 2.4)}</button>
          <div class="count">${pos + 1} / ${list.length}</div>
          <button class="round-btn" data-act="review-step" data-d="1" aria-label="${_t('اللي من بعد')}" ${pos === list.length - 1 ? 'disabled' : ''}>${icon('fwd', 22, 2.4)}</button>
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
    const edge = (dx * SIDE > 0 && state.pos === state.list.length - 1) || (dx * SIDE < 0 && state.pos === 0);
    drag.dx = edge ? dx / 4 : dx;
    drag.deck.style.transform = `translate3d(${drag.dx}px, 0, 0) rotate(${drag.dx / 60}deg)`;
    drag.deck.style.opacity = String(1 - Math.min(0.4, Math.abs(drag.dx) / 700));
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.on) return;
    dragged = true; setTimeout(() => { dragged = false; }, 50);
    const dir = Math.abs(d.dx) > 70 ? (d.dx > 0 ? 1 : -1) * SIDE : 0;
    const to = state.pos + dir;
    const now = { transform: d.deck.style.transform, opacity: d.deck.style.opacity };
    if (dir && to >= 0 && to < state.list.length) {
      let moved = false;
      const goOn = () => { if (!moved) { moved = true; reviewStep(dir); } };
      d.deck.animate([now, { transform: `translate3d(${dir * SIDE * 120}%, 0, 0) rotate(${dir * SIDE * 6}deg)`, opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).onfinish = goOn;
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
      ${nav(_t('الدروس'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('الدروس'))}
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
      ${nav(esc(l.title), { collapsible: true, backLabel: _t('الدروس') })}
      <section class="page">
        <div>
          <p class="eyebrow">${i + 1} / ${LESSONS.length}</p>
          ${largeTitle(esc(l.title))}
        </div>
        <article class="card lesson-body">${body}</article>
        ${topic ? group(row({ act: 'practice', id: topic.id, ic: 'bolt', color: 'var(--purple)', title: _t('تدرب'), sub: esc(topic.title) }), 'icons') : ''}
        <div class="btn-row">
          <button class="btn btn-gray" data-act="lesson-step" data-id="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'}>${icon('back', 18, 2.4)}</button>
          ${nextL
            ? `<button class="btn btn-filled" data-act="lesson-step" data-id="${esc(nextL.id)}">${_t('الجاي')} ${icon('fwd', 18, 2.4)}</button>`
            : `<button class="btn btn-filled" data-act="tests">${_t('السلاسل')} ${icon('fwd', 18, 2.4)}</button>`}
        </div>
      </section>`;
  }

  function markRead(id) {
    const read = P.get('lessons.read', []);
    if (!read.includes(id)) P.set('lessons.read', [...read, id]);
  }

  /* ---------------- Signs: one page grouped by family, a popup on each sign ---------------- */
  const sgColor = (gid) => SG.groups[gid]?.color || 'var(--tint)';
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
    const stats = Object.fromEntries(topicStats().map((t) => [t.id, t]));
    const groups = SIGNS.groups.map((g) => ({ ...g, list: SIGNS.signs.filter((s) => s.group === g.id) }));
    const shown = filter === 'all' ? groups : groups.filter((g) => g.id === filter);
    const short = (g) => SG.groups[g.id]?.short || g.title;
    const cell = (s) => {
      const h = items['s:' + s.id];
      const mark = h ? (h.at(-1) ? `<span class="sign-mark ok" aria-label="${_t('عرفتيها')}">${icon('check', 12, 3.4)}</span>` : `<span class="sign-mark bad" aria-label="${_t('غلطتي فيها')}">${icon('close', 12, 3.4)}</span>`) : '';
      return `<button class="sign-cell" data-act="sign-pop" data-id="${esc(s.id)}" aria-haspopup="dialog">${mark}<span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`;
    };
    return `
      ${nav(_t('علامات المرور'), { collapsible: true })}
      <nav class="sg-nav" aria-label="${_t('أنواع العلامات')}">
        <button class="sg-chip ${filter === 'all' ? 'on' : ''}" data-act="sg-filter" data-id="all">${_t('الكل <em>{0}</em>', SIGNS.signs.length)}</button>
        ${groups.map((g) => `<button class="sg-chip ${filter === g.id ? 'on' : ''}" style="--c:${sgColor(g.id)}" data-act="sg-filter" data-id="${g.id}"><i></i>${esc(short(g))} <em>${g.list.length}</em></button>`).join('')}
      </nav>
      <section class="page tight">
        ${largeTitle(_t('علامات المرور'))}
        ${filter === 'all' ? group(`
          ${row({ act: 'signs-quiz', ic: 'bolt', color: 'var(--purple)', title: _t('امتحان سريع'), value: CONFIG.signsQuizLength })}
          ${row({ act: 'sign-series', ic: 'sign', color: 'var(--gold)', title: _t('سلاسل العلامات'), value: SIGN_SERIES.length })}
        `, 'icons') : ''}
        ${shown.map((g) => {
          const t = stats['sign:' + g.id];
          return `
        <section class="sg-sec" style="--c:${sgColor(g.id)}">
          <header class="sg-head">
            <div class="grow"><h2>${esc(g.title)}</h2>${fr(g.fr)}</div>
            ${t?.mastery != null ? `<span class="val lvl-${t.level}">${pct(t.mastery)}%</span>` : ''}
            <span class="sg-count">${g.list.length}</span>
          </header>
          <p class="sg-rule">${esc(g.rule)}${SG.groups[g.id]?.tip ? ` ${esc(SG.groups[g.id].tip)}` : ''}</p>
          <div class="sign-grid">${g.list.map(cell).join('')}</div>
          ${filter !== 'all' ? `<button class="btn btn-filled btn-block" data-act="practice" data-id="sign:${g.id}">${_t('{0} امتحن راسك فـ{1}', icon('bolt', 18), esc(short(g)))}</button>` : ''}
        </section>`;
        }).join('')}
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
    const topLimit = (document.querySelector('.sg-nav')?.getBoundingClientRect().bottom ?? 52) + 8;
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

  function viewSign() {
    const s = getSign(state.id);
    const g = getGroup(s.group);
    const list = SIGNS.signs.filter((x) => x.group === s.group);
    const i = list.indexOf(s);
    return `
      ${nav(`${i + 1} / ${list.length}`, { cls: 'solid' })}
      <section class="page">
        <button class="sign-hero" data-act="zoom-sign" aria-label="${_t('كبر')}"><span class="sign-svg">${s.svg}</span></button>
        <div class="card sign-info">
          <span class="sign-code"><bdi>${esc(s.code)}</bdi></span>
          <h2>${esc(s.name)}</h2>
          ${fr(s.fr)}
          <p>${esc(s.desc)}</p>
        </div>
        ${SG.signs[s.id]?.scene ? `<figure class="sp-fig">${signScene(s)}<figcaption><span class="k ok"></span>${_t('مسموح')} <span class="k no"></span>${_t('ممنوع')} <span class="k wait"></span>${_t('نقص / تسنا')}</figcaption></figure>` : ''}
        ${SG.signs[s.id]?.do?.length ? `<div class="card sp-do"><b>${_t('{0} شنو خاصك دير', icon('check', 16))}</b><ul>${SG.signs[s.id].do.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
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
        <div class="nav-side"><button class="nav-icon" data-act="back" aria-label="${_t('خروج')}">${icon('close', 24, 2.2)}</button></div>
        <div class="q-count">${state.index + 1} / ${total}<small>${_t('العلامات')}</small></div>
        <div class="nav-side end"></div>
        <div class="progress"><i style="width:${(state.index / total) * 100}%"></i></div>
      </header>
      <section class="page">
        <div class="sign-hero"><span class="sign-svg">${s.svg}</span></div>
        <p class="q-text">${_t('شنو كتعني هاد العلامة؟')}</p>
        <div class="answers">${options}</div>
        ${picked ? `
        <div class="card feedback ${ok ? 'ok' : 'bad'}">
          <div class="feedback-head">${badge(ok ? 'check' : 'close')}<div><b>${ok ? _t('صحيح') : esc(s.name)}</b></div></div>
          <p>${esc(s.desc)}</p>
        </div>` : ''}
      </section>
      ${picked ? `<div class="bottom-bar"><button class="btn btn-filled btn-block" data-act="next-sign">${state.index < total - 1 ? _t('الجاية') : _t('النتيجة')} ${icon('fwd', 18, 2.4)}</button></div>` : ''}`;
  }

  function viewSignsResult() {
    const { score, total } = state;
    const pass = score >= Math.round(total * CONFIG.passRatio);
    const wrong = state.results.filter((r) => !r.ok).map((r) => getSign(r.id));
    const title = score === total ? _t('برافو') : pass ? _t('مزيان') : _t('راجع العلامات');
    return `
      ${nav(_t('النتيجة'), { back: false, collapsible: true, end: `<button class="nav-back" data-act="home" style="font-weight:600">${_t('سالي')}</button>` })}
      <section class="page">
        <div class="result-head ${pass ? 'pass' : 'fail'}">
          ${ring(pct(score / total), { size: 'xl', label: `${score}<small>/ ${total}</small>` })}
          <h1>${title}</h1>
        </div>
        ${wrong.length ? section(_t('غلطتي فيهم'), `<div class="sign-grid">${wrong.map((s) => `
            <button class="sign-cell" data-act="sign" data-id="${esc(s.id)}"><span class="sign-svg">${s.svg}</span><span>${esc(s.name)}</span></button>`).join('')}
          </div>`) : ''}
        <div class="stack">
          <button class="btn btn-filled btn-block" data-act="signs-retry">${icon('redo', 18, 2.2)} ${_t('عاود')}</button>
          <button class="btn btn-tinted btn-block" data-act="profile">${icon('chart', 18, 2.2)} ${_t('التحليل ديالي')}</button>
        </div>
      </section>`;
  }

  /* ---------------- Mistakes ---------------- */
  function viewMistakes() {
    const { questions, signs } = mistakeQuestions();
    const empty = !questions.length && !signs.length;
    return `
      ${nav(_t('أخطائي'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('أخطائي'))}
        ${empty ? `
          <div class="card empty">
            ${icon('check', 52, 1.6)}
            <b>${_t('ما كاين حتى غلط')}</b>
            <button class="btn btn-filled" data-act="tests">${_t('دوز سلسلة')}</button>
          </div>` : `
          <button class="btn btn-filled btn-block" data-act="train-mistakes">${icon('redo', 18, 2.2)} ${_t('راجع')} (${questions.length + signs.length})</button>`}
        ${questions.length ? section(`${_t('الأسئلة')} · ${questions.length}`, group(questions.map((q) => row({
          lead: q.image ? `<img class="thumb" src="${esc(q.image)}" alt="" loading="lazy">` : '',
          title: `<span class="clamp" style="font-size:15px">${esc(q.question)}</span>`, sub: esc(getTopic(q.topic)?.title || ''),
        })).join(''))) : ''}
        ${signs.length ? section(`${_t('العلامات')} · ${signs.length}`, `<div class="sign-grid">${signs.map((s) => `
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
      ${nav(_t('الإعدادات'), { collapsible: true })}
      <section class="page">
        ${largeTitle(_t('الإعدادات'))}
        ${group(row({ act: 'profiles', lead: avatarEl(me, 'md'), title: esc(me.name), sub: _t('بدل ولا زيد ملف') }))}
        ${group(`
          <div class="row">${`<span class="row-icon" style="--c:var(--teal)">${icon('globe', 18, 2.2)}</span>`}<span class="row-text"><b>${_t('اللغة')}</b></span>${langSeg()}</div>
          <div class="row">${`<span class="row-icon" style="--c:var(--indigo)">${icon('moon', 18, 2.2)}</span>`}<span class="row-text"><b>${_t('المظهر')}</b></span>
            <div class="seg">${THEMES.map((t) => `<button data-act="set-theme" data-v="${t}" aria-pressed="${t === theme}">${themeLabel(t)}</button>`).join('')}</div></div>
        `, 'icons')}
        ${section('', group(`
          ${row({ ic: Voice.on() ? 'sound' : 'mute', color: 'var(--tint)', title: _t('الصوت'), tail: switchEl('voice', Voice.on(), _t('الصوت'), noVoice) })}
          ${row({ ic: 'shuffle', color: 'var(--gold)', title: _t('خلط الأسئلة'), tail: switchEl('shuffle', Store.get('shuffle', false), _t('خلط الأسئلة')) })}
          ${row({ ic: 'motion', color: 'var(--purple)', title: _t('الحركة'), tail: switchEl('motion', fullMotion(), _t('الحركة')) })}
        `, 'icons'), noVoice ? _t('ما كاينش صوت لهاد اللغة فهاد الجهاز.') : '')}
        ${canCache ? section('', group(row({ act: 'download', ic: 'download', color: 'var(--green)', title: _t('حمل التصاور'), sub: _t('باش يخدمو بلا انترنيت'), value: `<span id="dl-value">${Offline.busy ? `${pct(Offline.done / Offline.total)}%` : ''}</span>`, chev: false }), 'icons')) : ''}
        ${section('', `<details class="group credits">
            <summary class="row"><span class="row-icon" style="--c:var(--gray)">${icon('info', 18, 2.2)}</span><span class="row-text"><b>${_t('مصدر الصور')}</b></span><span class="chev">${icon('fwd', 18, 2.4)}</span></summary>
            <div class="body">
              <p>${_t('العلامات: Wikimedia Commons (MA road sign، France road sign)، CC BY-SA / CC0 / الملكية العامة. صور الأسئلة: فيديوهات Code Amraoui Mehdi.')}</p>
              <ul>${SIGNS.signs.map((x) => `<li><a href="${esc(x.credit.url)}" target="_blank" rel="noopener"><bdi>${esc(x.credit.file)}</bdi></a> · <bdi>${esc(x.credit.author || '-')}</bdi> · <bdi>${esc(x.credit.license)}</bdi></li>`).join('')}</ul>
            </div>
          </details>`)}
        ${section('', group(row({ act: 'reset', ic: 'trash', color: 'var(--red)', title: `<span class="text-red">${_t('مسح التقدم')}</span>`, chev: false }), 'icons'),
          _t('القواعد الرسمية: مدونة السير (القانون 52.05).'))}
      </section>`;
  }

  // How many of the pictures are already on the phone.
  function paintOffline() {
    if (!canCache || Offline.busy) return;
    cachedCount().then((n) => {
      const el = document.getElementById('dl-value');
      if (el && !Offline.busy) el.textContent = n >= allMedia().length ? _t('كاملين') : `${pct(n / allMedia().length)}%`;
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
      case 'set-lang': LANG.set(el.dataset.v); break;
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
        if (confirm(_t('تمسح الملف ديال «{0}»؟', p.name))) { deleteProfile(p.id); resetTo(activeProfile() ? { screen: 'home' } : welcome()); }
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
        launchQuiz(wrong, 'train', { type: 'retry' }, _t('الغالطين'), true);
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
        launchQuiz(shuffle([...m.questions, ...m.signs.map(signQuestion)]), 'train', { type: 'mistakes' }, _t('الأخطاء'));
        break;
      }
      case 'practice': practiceTopic(id); break;
      // lessons
      case 'lesson': markRead(id); go({ screen: 'lesson', id }); break;
      case 'lesson-step': { const dir = LESSONS.findIndex((x) => x.id === id) > LESSONS.findIndex((x) => x.id === state.id) ? 'step' : 'step-back'; markRead(id); state.id = id; render(dir); break; }
      // signs
      case 'sign-pop': openSignPop(el, id); break;
      case 'sg-filter': state.filter = id; render(); break;
      case 'infractions': go({ screen: 'infractions' }); break;
      case 'inf-sec': go({ screen: 'inf-sec', id }); break;
      case 'inf-step': state.id = id; render('step'); break;
      case 'infractions-home': back(); break;
      case 'lights': go({ screen: 'lights' }); break;
      case 'light': go({ screen: 'light', id }); break;
      case 'light-step': state.id = id; render('step'); break;
      case 'lights-sim': go({ screen: 'lights-sim', sit: id || 'day' }); break;
      case 'sit': if (id) { state.sit = id; render(); } break;
      case 'lights-table': go({ screen: 'lights-table' }); break;
      case 'drive-3d': go({ screen: 'drive-3d', id }); break;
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
        if (confirm(_t('تمسح النتائج ديال «{0}»؟', p.name))) { Store.removePrefix(`p.${p.id}.`); render(); }
        break;
      }
    }
  });
  const paintOfflineBusy = () => { const el = document.getElementById('dl-value'); if (el) el.textContent = '0%'; };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && signPop) { closeSignPop(); return; }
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
      if (e.key === 'ArrowLeft') { reviewStep(SIDE); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { reviewStep(-SIDE); e.preventDefault(); }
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
