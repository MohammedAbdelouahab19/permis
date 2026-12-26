// Builds the app's question bank from the curated questions of each video (works on Windows and Mac, needs Chrome).
//   node build-series.mjs            [--check]  = only validate and report, write nothing
//
// Reads  out/videos.json, curated/<youtubeId>.json, out/slides + out/storyboards (pictures)
// Writes ../../app/data/series.json + series.js       questions, categories, series of 40
//        ../../app/assets/videos/<key>/qNN.jpg        question pictures (replace a file to replace a picture)
//        out/review.json                              duplicates removed, conflicts and doubts to look at
// Question ids never change, so the users' saved answers stay valid. Series are rebuilt (mixed like the real exam).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { addOriginals } from '../original/add-to-bank.mjs';

const APP = path.resolve('../../app');
// Without the pictures (out/storyboards is not in git) repeats cannot be recognised and hundreds would come back.
if (!fs.existsSync('out/storyboards')) { console.error('out/storyboards is missing: run the download step first (see app/README.md). To only add our own questions: node ../original/add-to-bank.mjs'); process.exit(1); }
const CHECK = process.argv.includes('--check');
const SIZE = 40;
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const CATEGORIES = [
  ['priority', 'الأسبقية', 'Priorité'], ['signs', 'العلامات والإشارات', 'Signalisation'],
  ['speed', 'السرعة والمسافات', 'Vitesse et distances'], ['overtaking', 'التجاوز والتقاطع', 'Dépassement et croisement'],
  ['parking', 'التوقف والوقوف', 'Arrêt et stationnement'], ['lights', 'الإنارة والرؤية', 'Éclairage et visibilité'],
  ['infractions', 'المخالفات والعقوبات', 'Infractions et sanctions'], ['driver', 'السائق: الكحول، الدوا والعيا', 'Le conducteur'],
  ['safety', 'السلامة والإسعاف', 'Sécurité et secours'], ['vehicle', 'الميكانيك والمركبة', 'Mécanique et véhicule'],
  ['admin', 'الوثائق والرخصة', 'Documents et permis'],
];
const TOPICS = new Set(CATEGORIES.map((c) => c[0]));

// v83 = series 83, e12 = mock exam 12, otherwise the YouTube id
function keyOf(v) {
  const n = v.title.match(/(\d{1,3})(?:\D{0,40}| .*أصعب.*)$/);
  const mock = v.title.match(/تجريبي رقم\s*(\d{1,2})/);
  if (mock) return { key: `e${mock[1]}`, number: null, label: `امتحان ${mock[1]}` };
  const s = v.title.match(/(?:س|سلسلة|السلسلة)\s*\)?\s*(?:رقم)?\s*(\d{1,3})\D*$/);
  if (s && n) return { key: `v${s[1]}`, number: +s[1], label: `س${s[1]}` };
  return { key: v.id, number: null, label: null };
}

const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;

/* ---- collect ---- */
const problems = [], vids = [], all = [];
for (const v of read('out/videos.json').reverse()) { // oldest first
  const f = `curated/${v.id}.json`;
  if (!fs.existsSync(f)) continue;
  const { key, number, label } = keyOf(v);
  const slides = fs.existsSync(`out/slides/${v.id}/slides.json`) ? read(`out/slides/${v.id}/slides.json`) : [];
  let list;
  try { list = read(f); } catch (e) { problems.push(`${v.id}: ${e.message}`); continue; }
  if (vids.some((x) => x.key === key)) problems.push(`${v.id}: key ${key} used twice`);
  if (list.length) vids.push({ key, youtubeId: v.id, number, label, title: v.title, url: v.url, channel: 'Code Amraoui Mehdi' });
  list.forEach((q, i) => {
    const id = `${key}-${String(i + 1).padStart(2, '0')}`;
    if (q.skip) return;
    const bad = !TOPICS.has(q.topic) ? `topic ${q.topic}` : !q.question?.trim() ? 'no question' : !(q.answers?.length >= 2) ? 'answers'
      : !q.correct?.length || !q.correct.every((n) => n >= 1 && n <= q.answers.length) ? 'correct' : null;
    if (bad) { problems.push(`${id} (${v.id}): ${bad}`); return; }
    // the slide on screen when the question starts; its first picture is taken before the answer is marked
    const slide = slides.filter((s) => s.end >= q.t).reduce((best, s) => (!best || Math.abs(s.start - q.t) < Math.abs(best.start - q.t) ? s : best), null);
    all.push({ q, id, i, key, vid: v.id, slide, rank: 0 });
  });
}

/* ---- pictures ---- */
const old = fs.existsSync(`${APP}/data/series.json`) ? read(`${APP}/data/series.json`) : { questions: [], series: [] };
const oldIds = new Set(old.questions.map((q) => q.id).filter((id) => !id.startsWith('o-'))); // o-… = our own questions, added at the end
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const byVid = Map.groupBy(all, (x) => x.vid);
for (const [vid, list] of byVid) {
  const dir = `out/storyboards/${vid}`;
  if (!fs.existsSync(`${dir}/meta.json`)) continue;
  const meta = read(`${dir}/meta.json`);
  const want = list.filter((x) => x.slide).map((x) => ({ id: x.id, photo: !!x.q.photoOnly, k: Math.round(x.slide.start / meta.interval) }));
  const per = meta.cols * meta.rows;
  const sheets = {};
  for (const w of want) { const m = Math.floor(w.k / per); sheets[m] ??= fs.readFileSync(`${dir}/${m}.webp`).toString('base64'); }
  const res = await page.evaluate(async ({ meta, want, sheets, per }) => {
    const { w, h, cols } = meta; const imgs = {};
    for (const m in sheets) { const i = new Image(); i.src = 'data:image/webp;base64,' + sheets[m]; await i.decode(); imgs[m] = i; }
    const out = {};
    for (const { id, photo, k } of want) {
      const im = imgs[Math.floor(k / per)], x = (k % cols) * w, y = Math.floor((k % per) / cols) * h;
      const cv0 = new OffscreenCanvas(w, h), cx = cv0.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, x, y, w, h, 0, 0, w, h);
      let cv = cv0;
      if (photo) { // keep only the photo: the text below already shows the answer, or belongs to another question
        const line = (r) => { const d = cx.getImageData(4, r, Math.round(w * 0.8), 1).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
        let cut = Math.round(h * 0.38); while (cut < h * 0.62 && line(cut) > 28) cut++;
        cv = new OffscreenCanvas(Math.round(w * 0.84), cut); cv.getContext('2d').drawImage(cv0, 0, 0);
      }
      const buf = new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
      // fingerprint of the photo alone: the same photo comes back in slides with another frame around it
      const mean = (px, py, pw, ph) => { const d = cx.getImageData(px, py, pw, ph).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
      let low = Math.round(h * 0.38); while (low < h * 0.66 && mean(8, low, Math.round(w * 0.75), 1) > 28) low++;
      if (low >= h * 0.66 - 1) low = Math.round(h * 0.52);
      let right = Math.round(w * 0.78); while (right < w - 1 && mean(right, Math.round(h * 0.6), 1, Math.round(h * 0.3)) < 60) right++;
      const s = new OffscreenCanvas(16, 8).getContext('2d', { willReadFrequently: true }); s.imageSmoothingQuality = 'high';
      s.drawImage(cv0, 3, h * 0.07, right - 5, low - h * 0.07 - 2, 0, 0, 16, 8);
      const d = s.getImageData(0, 0, 16, 8).data; const fp = [];
      for (let i = 0; i < d.length; i += 4) fp.push(d[i], d[i + 1], d[i + 2]);
      out[id] = { jpg: btoa(String.fromCharCode(...buf)), fp };
    }
    return out;
  }, { meta, want, sheets, per });
  list.forEach((x) => Object.assign(x, res[x.id]));
}
await browser.close();

/* ---- duplicates ----
 * A repeat has the same numbers, the same right answer, and either the same photo with a close text,
 * or (when the photo is not needed to answer) nearly the same text. */
const norm = (s) => s.normalize('NFKD').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  .replace(/(?<= |^)([فبلو]?)(ال|ل)?يمين(?= |$)/g, 'يمين').replace(/(?<= |^)([فبلو]?)(ال|ل)?(يسار|يسر)(?= |$)/g, 'يسار')
  .replace(/(?<= |^)[فبل]?لي(من|سر)(?= |$)/g, (m, x) => (x === 'من' ? 'يمين' : 'يسار'));
const FILLER = new Set('نعم لا واش وواش هاد هذا هذ ديال ديالو د من على علي في ف فال و ب ل كل اللي لي ليا هو هي يمكن بعد قبل 1 2 3 4'.split(' '));
const words = (s) => new Set(norm(s).split(' ').map((w) => (w.length > 4 ? w.replace(/^(ال|وال|بال|فال|لل)/, '') : w)).filter((w) => !FILLER.has(w)));
const sim = (a, b) => { if (!a.size && !b.size) return 1; let n = 0; a.forEach((x) => { if (b.has(x)) n++; }); return n / (a.size + b.size - n || 1); };
const nums = (s) => (s.match(/\d+([.,]\d+)?/g) || []).sort().join('|');
// words that turn a question into another one: two questions that differ on them are never repeats
const FLIP = [/يمين/, /يسار/, /نوقف|وقوف/, /نتوقف|توقف/, /تجاوز/, /قدام|امامي/, /خلف|لور/, /ممنوع|منع/, /تقابل/, /طريق السيار|سيار(?!ه)/, /حصر|فرمله/, /تدوير/, /تجديد/, /مستوي 1/, /مستوي 2/, /مستوي 3/];
const flips = (s) => { const t = norm(s); return FLIP.map((r) => +r.test(t)).join(''); };
const yesNo = (q) => q.answers.every((a) => /(نعم|لا|صحيح|خطأ)\s*$/.test(a));
for (const x of all) {
  const text = x.q.question + ' ' + x.q.answers.join(' ');
  x.w = words(text); x.n = nums(text); x.flip = flips(x.q.question + (yesNo(x.q) ? ' ' + x.q.answers.join(' ') : ''));
  x.right = words(x.q.correct.map((n) => x.q.answers[n - 1]).join(' ')); x.yn = yesNo(x.q);
  x.side = flips(x.q.correct.map((n) => x.q.answers[n - 1]).join(' '));
}
const photo = (a, b) => { // correlation, 1 = same photo
  if (!a.fp || !b.fp) return 0;
  const avg = (v) => v.reduce((s, n) => s + n, 0) / v.length, ma = avg(a.fp), mb = avg(b.fp);
  let s = 0, p = 0, q = 0; a.fp.forEach((v, i) => { s += (v - ma) * (b.fp[i] - mb); p += (v - ma) ** 2; q += (b.fp[i] - mb) ** 2; });
  return s / Math.sqrt(p * q || 1);
};
const sameText = (x, y) => {
  if (x.n !== y.n) return false;
  const t = sim(x.w, y.w);
  if (t < 0.35) return false;
  return photo(x, y) >= 0.8 || (t >= 0.6 && !(x.q.needsImage && y.q.needsImage));
};
const sameRight = (x, y) => (x.yn && y.yn ? x.q.answers.length === y.q.answers.length && `${x.q.correct}` === `${y.q.correct}` : x.q.correct.length === y.q.correct.length && sim(x.right, y.right) >= 0.5 && x.side === y.side);
all.sort((a, b) => oldIds.has(b.id) - oldIds.has(a.id)); // what the app already has wins (stable sort)
const kept = [], dups = [], conflicts = [];
for (const x of all) {
  const brief = (z) => ({ id: z.id, q: z.q.question, a: z.q.answers, c: z.q.correct });
  const close = kept.filter((y) => sameText(x, y));
  const twin = close.find((y) => x.flip === y.flip && sameRight(x, y));
  if (twin && !oldIds.has(x.id)) { dups.push([brief(x), brief(twin)]); continue; } // a question already in the app stays: users may have answered it
  const other = close.find((y) => x.flip === y.flip && sim(x.w, y.w) >= 0.75 && !sameRight(x, y));
  if (other) conflicts.push([brief(x), brief(other)]);
  kept.push(x);
}
const order = new Map(vids.map((v, i) => [v.key, i]));
kept.sort((a, b) => order.get(a.key) - order.get(b.key) || a.i - b.i);

/* ---- series: mixed like the real exam ----
 * Every series has SIZE questions that cover all the categories in the same proportions as the whole bank,
 * from many videos, with no two look-alike questions together and topics that do not follow each other.
 * Each question is in at least one series. The result only depends on the bank (fixed seed). */
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const rand = rng(20261218);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const byId = new Map(kept.map((x) => [x.id, x]));
const alike = (a, b) => a === b || (sim(a.w, b.w) >= 0.5 && a.flip === b.flip) || photo(a, b) >= 0.8;
const N = Math.ceil(kept.length / SIZE);
// deal the cards: one topic after the other, each topic shuffled, so every series gets its share of every topic
const deck = CATEGORIES.flatMap(([t]) => shuffle(kept.filter((x) => x.q.topic === t)));
const bins = Array.from({ length: N }, () => []);
deck.forEach((x, i) => bins[i % N].push(x));
// a series with too many questions from one video, or with two look-alikes: swap with the same topic elsewhere
const cost = (bin) => {
  let c = 0; const per = {};
  bin.forEach((x, i) => {
    per[x.key] = (per[x.key] || 0) + 1;
    for (let j = 0; j < i; j++) if (alike(x, bin[j])) c += 10;
  });
  Object.values(per).forEach((n) => { if (n > 2) c += n - 2; });
  c += Math.max(0, bin.filter((x) => x.q.doubt).length - 2) * 3;
  return c;
};
for (let round = 0; round < 6; round++) {
  let moved = 0;
  for (let a = 0; a < N; a++) for (let i = 0; i < bins[a].length; i++) {
    const before = cost(bins[a]);
    if (!before) break;
    const x = bins[a][i];
    for (let b = 0; b < N; b++) {
      if (b === a) continue;
      const j = bins[b].findIndex((y) => y.q.topic === x.q.topic);
      if (j < 0) continue;
      const y = bins[b][j], cb = cost(bins[b]);
      bins[a][i] = y; bins[b][j] = x;
      if (cost(bins[a]) + cost(bins[b]) < before + cb) { moved++; break; }
      bins[a][i] = x; bins[b][j] = y;
    }
  }
  if (!moved) break;
}
// fill the short series with questions of the topics they lack most, used once already
const share = Object.fromEntries(CATEGORIES.map(([t]) => [t, kept.filter((x) => x.q.topic === t).length / kept.length]));
const uses = new Map();
bins.forEach((bin) => bin.forEach((x) => uses.set(x.id, 1)));
for (const bin of bins) {
  while (bin.length < SIZE) {
    const lack = CATEGORIES.map(([t]) => [t, share[t] * SIZE - bin.filter((x) => x.q.topic === t).length]).sort((p, q) => q[1] - p[1]);
    let pick = null;
    for (const [t] of lack) {
      pick = shuffle(kept.filter((x) => x.q.topic === t && !x.q.doubt && !bin.includes(x) && !bin.some((y) => alike(x, y) || y.key === x.key)))
        .sort((p, q) => uses.get(p.id) - uses.get(q.id))[0];
      if (pick) break;
    }
    if (!pick) throw new Error('cannot fill a series');
    uses.set(pick.id, uses.get(pick.id) + 1); bin.push(pick);
  }
}
// order inside a series: shuffled, never the same topic twice in a row when it can be helped
const arrange = (bin) => {
  const left = shuffle(bin.slice()), out = [];
  while (left.length) {
    const k = left.findIndex((x) => x.q.topic !== out.at(-1)?.q.topic);
    out.push(left.splice(k < 0 ? 0 : k, 1)[0]);
  }
  return out;
};
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h.toString(36).slice(0, 5); };
const series = bins.map((bin, k) => {
  const ids = arrange(bin).map((x) => x.id);
  // the id changes with the content, so a best score never sticks to other questions
  return { id: `m${String(k + 1).padStart(2, '0')}-${hash([...ids].sort().join())}`, title: `السلسلة ${k + 1}`, questions: ids };
});
const mix = series.map((s) => s.questions.map((id) => byId.get(id)));
const spread = CATEGORIES.map(([t]) => { const n = mix.map((b) => b.filter((x) => x.q.topic === t).length); return `${t} ${Math.min(...n)}-${Math.max(...n)}`; });
console.log(`${series.length} series of ${SIZE}: ${spread.join(', ')}`);
console.log(`look-alike pairs inside a series: ${mix.reduce((s, b) => s + b.reduce((c, x, i) => c + b.slice(0, i).filter((y) => alike(x, y)).length, 0), 0)}, `
  + `max from one video: ${Math.max(...mix.map((b) => Math.max(...[...Map.groupBy(b, (x) => x.key).values()].map((l) => l.length))))}, `
  + `questions used twice: ${[...uses.values()].filter((n) => n > 1).length}`);

/* ---- sign series: only the "signs" category (signs and road situations), SIZE questions each ----
 * Dealt like the mixed series, then the short ones are filled with sign questions used once already. */
const signPool = shuffle(kept.filter((x) => x.q.topic === 'signs'));
const NS = Math.ceil(signPool.length / SIZE);
const sbins = Array.from({ length: NS }, () => []);
signPool.forEach((x, i) => sbins[i % NS].push(x));
const suses = new Map(signPool.map((x) => [x.id, 1]));
for (const bin of sbins) {
  while (bin.length < SIZE) {
    const pick = shuffle(signPool.filter((x) => !bin.includes(x) && !x.q.doubt && !bin.some((y) => alike(x, y))))
      .sort((p, q) => suses.get(p.id) - suses.get(q.id))[0];
    if (!pick) throw new Error('cannot fill a sign series');
    suses.set(pick.id, suses.get(pick.id) + 1); bin.push(pick);
  }
}
const signSeries = sbins.map((bin, k) => {
  const ids = shuffle(bin.slice()).map((x) => x.id);
  return { id: `sg${String(k + 1).padStart(2, '0')}-${hash([...ids].sort().join())}`, title: `سلسلة العلامات ${k + 1}`, questions: ids };
});
console.log(`${signSeries.length} sign series of ${SIZE} from ${signPool.length} sign questions, used twice: ${[...suses.values()].filter((n) => n > 1).length}`);

/* ---- write ---- */
const per = {}; kept.forEach((x) => { per[x.q.topic] = (per[x.q.topic] || 0) + 1; });
console.log(`${vids.length} videos, ${all.length} questions read, ${dups.length} duplicates removed -> ${kept.length} questions`);
console.log(`${conflicts.length} conflicts, ${all.filter((x) => x.q.doubt).length} doubts, ${kept.filter((x) => !x.jpg && !x.q.frame).length} without picture`);
console.log('per category:', JSON.stringify(per));
if (problems.length) console.log('PROBLEMS\n ' + problems.join('\n '));
const missing = [...oldIds].filter((id) => !kept.some((x) => x.id === id));
if (missing.length) console.log('PROBLEM: ids that were in the app are gone:', missing.join(' '));
fs.writeFileSync('out/review.json', JSON.stringify({ doubts: all.filter((x) => x.q.doubt).map((x) => ({ id: x.id, video: x.vid, ...x.q })), conflicts, dups }, null, 1));
if (CHECK) process.exit(0);
if (problems.length || missing.length) { console.log('nothing written'); process.exit(1); }

const questions = kept.map(({ q, id, i, key, jpg }) => {
  const rel = `assets/videos/${key}/q${String(i + 1).padStart(2, '0')}.jpg`;
  const file = path.join(APP, rel);
  if (!fs.existsSync(file) && jpg) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(jpg, 'base64')); } // never overwrite a better picture
  return {
    id, video: key, n: i + 1, time: fmt(q.t), timeSec: q.t, answerTimeSec: q.tAns || q.t,
    image: fs.existsSync(file) ? rel : null, question: q.question,
    audio: fs.existsSync(`${APP}/assets/audio/${id}.mp3`) ? `assets/audio/${id}.mp3` : undefined, // made by tools/tts
    answers: q.answers.map((text, k) => ({ n: k + 1, text })), correct: [...q.correct].sort(), explanation: q.explanation, topic: q.topic,
  };
});
const data = addOriginals({ version: 2, passMark: 32, examSize: SIZE, categories: CATEGORIES.map(([id, title, fr]) => ({ id, title, fr })), videos: vids, questions, series, signSeries });
fs.writeFileSync(`${APP}/data/series.json`, JSON.stringify(data, null, 1));
fs.writeFileSync(`${APP}/data/series.js`, '// AUTO-GENERATED from series.json by tools/youtube/build-series.mjs - do not edit by hand\n'
  + `window.PERMIS_DATA = ${JSON.stringify(data)};\n`);
console.log(`${data.questions.length} questions, ${data.series.length} series, ${signSeries.length} sign series written`);
