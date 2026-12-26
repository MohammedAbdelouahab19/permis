// Adds our own questions (questions.json here, sketches in app/assets/original) to the app's question bank,
// as their own series after the mixed ones. Safe to run again: it replaces what it added before.
//   node tools/original/add-to-bank.mjs          (tools/youtube/build-series.mjs calls addOriginals() itself)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '../../app');

export function addOriginals(data) {
  const topics = new Set(data.categories.map((c) => c.id));
  const own = JSON.parse(fs.readFileSync(path.join(HERE, 'questions.json'), 'utf8')).map((q, i) => {
    if (!topics.has(q.topic) || !q.correct.length || !q.correct.every((n) => n >= 1 && n <= q.answers.length)) throw new Error(`bad question ${q.id}`);
    const sketch = `assets/original/${q.id}.svg`;
    return {
      id: `o-${q.id}`, video: null, n: i + 1, time: '', timeSec: 0, answerTimeSec: 0,
      image: q.image || (q.photo && fs.existsSync(path.join(APP, sketch)) ? sketch : null),
      question: q.question, answers: q.answers.map((text, k) => ({ n: k + 1, text })),
      correct: [...q.correct].sort(), explanation: q.explanation, topic: q.topic,
      signIds: q.signs?.length ? q.signs : undefined, // official sign pictures shown with the question
    };
  });
  const questions = data.questions.filter((q) => !q.id.startsWith('o-')).concat(own);
  const series = data.series.filter((s) => !s.id.startsWith('own'));
  for (let k = 0; k < own.length; k += data.examSize) {
    const block = own.slice(k, k + data.examSize);
    if (block.length < data.examSize) throw new Error(`our questions must fill series of ${data.examSize}`);
    series.push({ id: `own${String(k / data.examSize + 1).padStart(2, '0')}`, title: `السلسلة ${series.length + 1}`, questions: block.map((q) => q.id) });
  }
  return { ...data, questions, series };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = addOriginals(JSON.parse(fs.readFileSync(`${APP}/data/series.json`, 'utf8')));
  fs.writeFileSync(`${APP}/data/series.json`, JSON.stringify(data, null, 1));
  fs.writeFileSync(`${APP}/data/series.js`, '// AUTO-GENERATED from series.json by tools/youtube/build-series.mjs - do not edit by hand\n'
    + `window.PERMIS_DATA = ${JSON.stringify(data)};\n`);
  console.log(`${data.questions.length} questions, ${data.series.length} series`);
}
