// YouTube scraper for the permis app (uses the installed Google Chrome through playwright-core).
//   node scrape.mjs list [N]        -> out/videos.json            (latest N videos of the channel, default 20)
//   node scrape.mjs transcripts     -> out/transcripts/<id>.json  (timed transcript of each video)
//   node scrape.mjs storyboards     -> out/storyboards/<id>/      (the 320x180 preview pictures YouTube shows over the seek bar)
// Question images: YouTube stops streaming to automated browsers after ~1 min and we do not work around that.
// The preview pictures are enough to read every slide (see slides.mjs); for sharp ones, use the video files (attach-frames.py).
// A separate Chrome profile is used (out/.profile), never your own Chrome profile.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const CHANNEL = 'https://www.youtube.com/@codeamraouimehdi/videos';
const OUT = path.resolve('out');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJSON = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJSON = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); };

async function open() {
  const ctx = await chromium.launchPersistentContext(path.join(OUT, process.env.PROFILE || '.profile'), {
    channel: 'chrome',
    headless: process.env.HEADLESS !== '0',
    locale: 'fr-FR',
    viewport: { width: 1280, height: 900 },
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  return { ctx, page };
}

// Cookie wall: always pick the privacy-preserving choice.
async function consent(page) {
  if (!/consent\./.test(page.url()) && !(await page.locator('ytd-consent-bump-v2-lightbox').count())) return;
  const btn = page.getByRole('button', { name: /Reject all|Tout refuser|Rechazar todo|رفض الكل/i }).first();
  if (await btn.count()) { await btn.click(); await page.waitForLoadState('domcontentloaded'); await sleep(1500); }
}

async function list(n = 20) {
  const { ctx, page } = await open();
  await page.goto(CHANNEL, { waitUntil: 'domcontentloaded' });
  await consent(page);
  await page.waitForSelector('a[href*="/watch?v="]', { timeout: 45000 });
  let videos = [];
  for (let i = 0, still = 0, last = 0; still < 5 && videos.length < n; i++) {
    still = videos.length === last ? still + 1 : 0; // the page stopped giving new videos
    last = videos.length;
    videos = await page.evaluate(() => {
      const seen = new Map();
      const items = document.querySelectorAll('ytd-rich-item-renderer, ytd-grid-video-renderer');
      items.forEach((it) => {
        const a = it.querySelector('a#video-title-link, a#video-title, a.yt-lockup-metadata-view-model-wiz__title, a[href*="/watch?v="]');
        if (!a) return;
        const id = new URL(a.href, location.href).searchParams.get('v');
        if (!id || seen.has(id)) return;
        const titleEl = it.querySelector('#video-title, .yt-lockup-metadata-view-model-wiz__title, h3');
        const dur = it.querySelector('ytd-thumbnail-overlay-time-status-renderer, .badge-shape-wiz__text, badge-shape');
        seen.set(id, { id, title: (titleEl?.textContent || a.title || '').trim(), duration: (dur?.textContent || '').trim() });
      });
      return [...seen.values()];
    });
    await page.mouse.wheel(0, 4000);
    await sleep(1500);
  }
  videos = videos.slice(0, n).map((v) => ({ ...v, url: `https://www.youtube.com/watch?v=${v.id}` }));
  writeJSON(path.join(OUT, 'videos.json'), videos);
  console.log(`saved ${videos.length} videos`);
  videos.forEach((v, i) => console.log(i + 1, v.id, v.duration, v.title));
  await ctx.close();
}

async function getTranscript(page, id) {
  await page.goto(`https://www.youtube.com/watch?v=${id}`, { waitUntil: 'domcontentloaded' });
  await consent(page);
  await page.waitForSelector('ytd-watch-metadata', { timeout: 45000, state: 'attached' });
  await sleep(3000);
  await page.locator('#description-inline-expander #expand, tp-yt-paper-button#expand').first().click().catch(() => {});
  await sleep(1000);
  const btns = page.getByRole('button', { name: /Afficher la transcription|Show transcript|عرض النص/i });
  for (let i = 0; i < await btns.count(); i++) {
    if (await btns.nth(i).isVisible().catch(() => false)) { await btns.nth(i).click(); break; }
  }
  await page.waitForSelector('transcript-segment-view-model, ytd-transcript-segment-renderer', { timeout: 30000, state: 'attached' });
  await sleep(2000);
  return page.evaluate(() => [...document.querySelectorAll('transcript-segment-view-model, ytd-transcript-segment-renderer')].map((s) => {
    const lines = s.innerText.split('\n').map((l) => l.trim()).filter(Boolean);
    const ts = lines[0] || '0:00';
    const t = ts.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    const text = lines.slice(1).filter((l) => !/^\d+\s*(seconde|minute|heure)/i.test(l)).join(' ');
    return { t, ts, text };
  }).filter((x) => x.text && !/^\[.*\]$/.test(x.text)));
}

async function transcripts() {
  const videos = readJSON(path.join(OUT, 'videos.json'), []);
  const { ctx, page } = await open();
  for (const v of videos) {
    const f = path.join(OUT, 'transcripts', `${v.id}.json`);
    if (fs.existsSync(f)) { console.log('skip', v.id); continue; }
    try {
      const segs = await getTranscript(page, v.id);
      writeJSON(f, segs);
      fs.writeFileSync(f.replace(/\.json$/, '.txt'), segs.map((s) => `${s.ts}  ${s.text}`).join('\n'));
      console.log('ok', v.id, segs.length, 'segments');
    } catch (e) {
      console.log('FAIL', v.id, e.message.split('\n')[0]);
    }
    await sleep(2000);
  }
  await ctx.close();
}

async function storyboards() {
  const videos = readJSON(path.join(OUT, 'videos.json'), []);
  const { ctx, page } = await open();
  for (const v of videos) {
    const dir = path.join(OUT, 'storyboards', v.id);
    if (fs.existsSync(path.join(dir, 'meta.json'))) continue;
    try {
      await page.goto(`https://www.youtube.com/watch?v=${v.id}`, { waitUntil: 'domcontentloaded' });
      await consent(page);
      const spec = await page.evaluate(() => window.ytInitialPlayerResponse?.storyboards?.playerStoryboardSpecRenderer?.spec);
      if (!spec) throw new Error('no storyboard');
      await page.goto('about:blank'); // no need to play the video
      const [base, ...levels] = spec.split('|');
      const L = levels.length - 1;
      const [w, h, count, cols, rows, interval, name, sigh] = levels[L].split('#');
      const sheets = Math.ceil(count / (cols * rows));
      fs.mkdirSync(dir, { recursive: true });
      for (let m = 0; m < sheets; m++) {
        const url = base.replace('$L', L).replace('$N', name).replace('$M', m) + '&sigh=' + sigh;
        const r = await page.request.get(url);
        if (!r.ok()) throw new Error(`sheet ${m}: ${r.status()}`);
        fs.writeFileSync(path.join(dir, `${m}.webp`), await r.body());
        await sleep(150);
      }
      writeJSON(path.join(dir, 'meta.json'), { w: +w, h: +h, count: +count, cols: +cols, rows: +rows, interval: +interval / 1000, sheets });
      console.log('ok', v.id, sheets, 'sheets');
    } catch (e) {
      console.log('FAIL', v.id, e.message.split('\n')[0]);
    }
    await sleep(1500);
  }
  await ctx.close();
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'list') await list(Number(arg) || 20);
else if (cmd === 'transcripts') await transcripts();
else if (cmd === 'storyboards') await storyboards();
else console.log('usage: node scrape.mjs list|transcripts|storyboards');
