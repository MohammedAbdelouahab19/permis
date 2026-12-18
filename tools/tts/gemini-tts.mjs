// Question audio, made with Gemini text-to-speech (the voices of Google AI Studio).
//   node gemini-tts.mjs                 all questions that have no audio yet
//   node gemini-tts.mjs v27 e4          only these videos
//   node gemini-tts.mjs --sample 3      3 questions only, to listen before doing all of them
//   node gemini-tts.mjs --dry           show the text that would be read, call nothing
//
// The key: make one at https://aistudio.google.com/apikey, then put it in tools/tts/.env as
//   GEMINI_API_KEY=...
// (.env is ignored by git; the key never goes in the app). Optional in .env: TTS_MODEL, TTS_VOICE.
//
// Writes app/assets/audio/<questionId>.mp3 (mono, 32 kbps: about 4 KB a second), then adds "audio"
// to the questions in app/data/series.json + series.js. Files already there are kept: stop and run again any time.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// lamejs' own entry point is broken (MPEGMode is not defined); its one-file build works
const lame = (() => { const box = {}; vm.runInNewContext(fs.readFileSync('node_modules/lamejs/lame.all.js', 'utf8') + '\nthis.lamejs = lamejs;', box); return box.lamejs; })();
const APP = path.resolve('../../app');
const OUT = `${APP}/assets/audio`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const VOICE = process.env.TTS_VOICE || 'Charon'; // calm, clear male voice; others: Kore, Puck, Aoede...
const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const sampleAt = args.indexOf('--sample');
const SAMPLE = sampleAt >= 0 ? Number(args[sampleAt + 1]) || 3 : 0;
const only = args.filter((a, i) => !a.startsWith('--') && i !== sampleAt + 1);

const data = JSON.parse(fs.readFileSync(`${APP}/data/series.json`, 'utf8'));
// The same text the app reads: the question, then each answer with its number.
const speech = (q) => `${q.question.replace(/\n/g, '، ').replace(/[\s:.]+$/, '')}.\n${q.answers.map((a) => `${a.n}، ${a.text}.`).join('\n')}`;
const PROMPT = 'Read this question of the Moroccan driving licence exam aloud, slowly and clearly, with a calm voice and a Moroccan accent, '
  + 'like the examiner in the exam room. Leave a short pause before each numbered answer. Read only the text:\n\n';

let todo = data.questions.filter((q) => (!only.length || only.includes(q.video)) && !fs.existsSync(`${OUT}/${q.id}.mp3`));
if (SAMPLE) todo = todo.slice(0, SAMPLE);
console.log(`${todo.length} questions to read (${MODEL}, voice ${VOICE})`);
if (DRY) { todo.slice(0, 5).forEach((q) => console.log(`\n${q.id}\n${speech(q)}`)); process.exit(0); }
if (!todo.length) { patchData(); process.exit(0); }
if (!KEY) { console.log('No key: put GEMINI_API_KEY=... in tools/tts/.env (see the top of this file).'); process.exit(1); }

function mp3(pcm, rate) {
  const enc = new lame.Mp3Encoder(1, rate, 32);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  const out = [];
  for (let i = 0; i < samples.length; i += 1152) {
    const b = enc.encodeBuffer(samples.subarray(i, i + 1152));
    if (b.length) out.push(Buffer.from(b));
  }
  out.push(Buffer.from(enc.flush()));
  return Buffer.concat(out);
}

async function speak(text) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT + text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part) throw new Error('no audio in the answer');
      const rate = Number(part.inlineData.mimeType?.match(/rate=(\d+)/)?.[1]) || 24000;
      return mp3(Buffer.from(part.inlineData.data, 'base64'), rate);
    }
    const msg = body.error?.message || res.statusText;
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const wait = Number(body.error?.details?.find((d) => d.retryDelay)?.retryDelay?.replace('s', '')) || 20 * attempt;
      if (/per day|PerDay/i.test(msg)) throw Object.assign(new Error(`daily limit reached: run again tomorrow (${msg.slice(0, 120)})`), { stop: true });
      console.log(`  wait ${wait}s (${res.status})`);
      await sleep(wait * 1000 + 500);
      continue;
    }
    throw Object.assign(new Error(`${res.status}: ${msg.slice(0, 200)}`), { stop: res.status === 400 || res.status === 403 || res.status === 404 });
  }
}

// Adds "audio" to each question that has its file, in series.json and series.js.
function patchData() {
  let n = 0;
  for (const q of data.questions) {
    const rel = `assets/audio/${q.id}.mp3`;
    if (fs.existsSync(`${APP}/${rel}`)) { q.audio = rel; n++; } else delete q.audio;
  }
  fs.writeFileSync(`${APP}/data/series.json`, JSON.stringify(data, null, 1));
  fs.writeFileSync(`${APP}/data/series.js`, '// AUTO-GENERATED from series.json by tools/youtube/build-series.mjs - do not edit by hand\n'
    + `window.PERMIS_DATA = ${JSON.stringify(data)};\n`);
  console.log(`${n} questions have audio`);
}

fs.mkdirSync(OUT, { recursive: true });
let done = 0, failed = 0;
for (const q of todo) {
  try {
    const file = await speak(speech(q));
    fs.writeFileSync(`${OUT}/${q.id}.mp3`, file);
    done++;
    if (done % 10 === 0 || done === todo.length) console.log(`${done}/${todo.length}`);
  } catch (e) {
    failed++;
    console.log(`${q.id}: ${e.message}`);
    if (e.stop) break;
  }
}
patchData();
console.log(`done: ${done} new, ${failed} failed`);
