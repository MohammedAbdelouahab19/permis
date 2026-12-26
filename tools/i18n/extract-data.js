// Collect every string with Arabic letters from the data files -> tools/i18n/data-strings.json
// Usage: node tools/i18n/extract-data.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const APP = path.join(__dirname, '../../app');
const FILES = ['series', 'signs', 'lessons', 'rules', 'infractions', 'lights', 'signs-guide'];
const SKIP = new Set(['videos', 'channel', 'url', 'youtubeId']);   // third-party video titles stay as they are
const ctx = { window: {} }; vm.createContext(ctx);
for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(APP, 'data', f + '.js'), 'utf8'), ctx);
const AR = /[\u0600-\u06FF]/;
const out = new Map();   // string -> where (first place seen)
const walk = (v, where) => {
  if (typeof v === 'string') { if (AR.test(v) && !out.has(v)) out.set(v, where); return; }
  if (Array.isArray(v)) return v.forEach((x, i) => walk(x, where));
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SKIP.has(k)) walk(x, where);
};
for (const [k, v] of Object.entries(ctx.window)) walk(v, k);
const list = [...out].map(([s, w]) => ({ s, w }));
fs.writeFileSync(path.join(__dirname, 'data-strings.json'), JSON.stringify(list, null, 1));
console.log(list.length, 'strings', list.reduce((a, x) => a + x.s.length, 0), 'chars', Object.keys(ctx.window).join(','));
