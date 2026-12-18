// Cuts the storyboard pictures of each video (scrape.mjs storyboards) into question slides.
//   node slides.mjs [id ...]   -> out/slides/<id>/slides.json   [{ n, start, end }]  seconds
//                                 out/slides/<id>/sheet-K.jpg   12 slides per sheet, with number + start time;
//                                                               each shows the END of the slide, when the answer is marked
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('out');
const DIFF = Number(process.env.DIFF || 9);  // mean gray difference between two frames that means "new slide"
const TEXT = Number(process.env.TEXT || 6); // same, on the text part only (two questions can share one picture)
const ids = process.argv.slice(2).length ? process.argv.slice(2)
  : fs.readdirSync(path.join(OUT, 'storyboards')).filter((id) => fs.existsSync(path.join(OUT, 'storyboards', id, 'meta.json')));

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const id of ids) {
  const src = path.join(OUT, 'storyboards', id);
  const dest = path.join(OUT, 'slides', id);
  if (!process.argv[2] && fs.existsSync(path.join(dest, 'slides.json'))) continue;
  const meta = JSON.parse(fs.readFileSync(path.join(src, 'meta.json'), 'utf8'));
  const sheets = Array.from({ length: meta.sheets }, (_, m) => fs.readFileSync(path.join(src, `${m}.webp`)).toString('base64'));
  const res = await page.evaluate(async ({ meta, sheets, DIFF, TEXT }) => {
    const { w, h, cols, rows, count, interval } = meta;
    const imgs = [];
    for (const b of sheets) { const i = new Image(); i.src = 'data:image/webp;base64,' + b; await i.decode(); imgs.push(i); }
    const at = (k) => [imgs[Math.floor(k / (cols * rows))], (k % cols) * w, Math.floor((k % (cols * rows)) / cols) * h];
    const textCv = new OffscreenCanvas(132, 40).getContext('2d', { willReadFrequently: true });
    const text = [];
    const small = new OffscreenCanvas(64, 36).getContext('2d', { willReadFrequently: true });
    const gray = [];
    for (let k = 0; k < count; k++) {
      const [im, x, y] = at(k);
      small.drawImage(im, x, y, w, h, 0, 0, 64, 36);
      const d = small.getImageData(0, 0, 64, 36).data;
      gray.push(Float32Array.from({ length: 64 * 36 }, (_, i) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3));
      textCv.drawImage(im, x, y + h * 0.56, w * 0.82, h * 0.44, 0, 0, 132, 40);
      const e = textCv.getImageData(0, 0, 132, 40).data;
      text.push(Float32Array.from({ length: 132 * 40 }, (_, i) => (e[i * 4] + e[i * 4 + 1] + e[i * 4 + 2]) / 3));
    }
    const diffs = gray.map((g, k) => (k ? g.reduce((a, v, i) => a + Math.abs(v - gray[k - 1][i]), 0) / g.length : 999));
    const tdiffs = text.map((g, k) => (k ? g.reduce((a, v, i) => a + Math.abs(v - text[k - 1][i]), 0) / g.length : 999));
    const slides = [];
    diffs.forEach((d, k) => { if (d > DIFF || tdiffs[k] > TEXT) slides.push({ a: k, b: k }); else slides.at(-1).b = k; });
    const out = [];
    const C = 3, R = 4, W = w < 200 ? w * 2 : w, H = w < 200 ? h * 2 : h; // enlarge the very small ones
    for (let s = 0; s < slides.length; s += C * R) {
      const part = slides.slice(s, s + C * R);
      const cv = new OffscreenCanvas(C * W, Math.ceil(part.length / C) * (H + 18)); const c = cv.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.font = 'bold 14px Arial';
      part.forEach((p, i) => {
        const x = (i % C) * W, y = Math.floor(i / C) * (H + 18); const [im, sx, sy] = at(p.b);
        c.drawImage(im, sx, sy, w, h, x, y + 18, W, H);
        c.fillStyle = '#c00'; c.fillText(`slide ${s + i + 1}   t=${Math.round(p.a * interval)}-${Math.round(p.b * interval)}s`, x + 4, y + 14);
      });
      const buf = new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
      let str = ''; for (let i = 0; i < buf.length; i += 8192) str += String.fromCharCode(...buf.subarray(i, i + 8192));
      out.push(btoa(str));
    }
    return { out, slides: slides.map((p, i) => ({ n: i + 1, start: Math.round(p.a * interval), end: Math.round(p.b * interval) })), diffs: tdiffs.map((d, k) => `${diffs[k].toFixed(0)}/${d.toFixed(1)}`) };
  }, { meta, sheets, DIFF, TEXT });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'slides.json'), JSON.stringify(res.slides));
  res.out.forEach((b, k) => fs.writeFileSync(path.join(dest, `sheet-${k + 1}.jpg`), Buffer.from(b, 'base64')));
  console.log(id, res.slides.length, 'slides', `interval ${meta.interval}s`);
  if (process.env.DEBUG) console.log(res.diffs.join(' '));
}
await browser.close();
