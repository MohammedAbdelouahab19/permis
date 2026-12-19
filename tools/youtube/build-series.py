#!/usr/bin/env python3
"""Builds the app's question bank from the curated questions of each video.

Reads  out/videos.json + curated/<youtubeId>.json   (one file per video, written after reviewing the drafts)
       ../original/questions.json                  (our own questions; sketches from ../original/sketch.py)
Writes ../../app/data/series.json + series.js       (questions, categories, series of 40)
       ../../app/assets/videos/<key>/qNN.jpg        (question frames)

curated/<id>.json = [{ idx, t, tAns, frame, question, answers:[...], correct:[n], explanation, topic }]
"""
import json
import random
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'out'
APP = HERE.parent.parent / 'app'
SERIES_SIZE = 40

CATEGORIES = [
    ('priority', 'الأسبقية', 'Priorité'),
    ('signs', 'العلامات والإشارات', 'Signalisation'),
    ('speed', 'السرعة والمسافات', 'Vitesse et distances'),
    ('overtaking', 'التجاوز والتقاطع', 'Dépassement et croisement'),
    ('parking', 'التوقف والوقوف', 'Arrêt et stationnement'),
    ('lights', 'الإنارة والرؤية', 'Éclairage et visibilité'),
    ('infractions', 'المخالفات والعقوبات', 'Infractions et sanctions'),
    ('driver', 'السائق: الكحول، الدوا والعيا', 'Le conducteur'),
    ('safety', 'السلامة والإسعاف', 'Sécurité et secours'),
    ('vehicle', 'الميكانيك والمركبة', 'Mécanique et véhicule'),
    ('admin', 'الوثائق والرخصة', 'Documents et permis'),
]
CAT_IDS = {c[0] for c in CATEGORIES}


def fmt(t):
    return f'{t // 60}:{t % 60:02d}'


def series_number(title):
    import re
    m = re.findall(r'(\d{2,3})\s*$', title.strip()) or re.findall(r'(?:رقم|س)\s*\(?\w?\)?\s*(\d{2,3})', title)
    return int(m[-1]) if m else None


def main():
    videos = json.loads((OUT / 'videos.json').read_text())
    vids, questions, pending = [], [], []
    for v in reversed(videos):  # oldest first
        cur = HERE / 'curated' / f"{v['id']}.json"
        if not cur.exists():
            continue
        num = series_number(v['title'])
        key = f'v{num}' if num else v['id']
        vids.append({'key': key, 'youtubeId': v['id'], 'number': num, 'title': v['title'], 'url': v['url'], 'channel': 'Code Amraoui Mehdi'})
        dest = APP / 'assets' / 'videos' / key
        dest.mkdir(parents=True, exist_ok=True)
        for i, q in enumerate(json.loads(cur.read_text(encoding='utf-8')), 1):
            if q.get('skip'):
                continue
            if (q.get('needsImage') or q.get('verify')) and not q.get('frame'):
                pending.append(f"{key}-{i:02d}")  # waits for its slide image (video file)
                continue
            assert q['topic'] in CAT_IDS, (v['id'], q['idx'], q['topic'])
            assert q['correct'] and all(1 <= n <= len(q['answers']) for n in q['correct']), (v['id'], q['idx'])
            img = dest / f'q{i:02d}.jpg'
            image = None
            if q.get('frame'):
                src = Path(q['frame'])
                if not src.is_absolute():
                    src = HERE / src
                if src.resolve() != img.resolve() and (not img.exists() or img.stat().st_mtime < src.stat().st_mtime):
                    subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth', '720',
                                    str(src), '--out', str(img)], check=True, capture_output=True)
                image = f'assets/videos/{key}/q{i:02d}.jpg'
            questions.append({
                'id': f'{key}-{i:02d}', 'video': key, 'n': i,
                'time': fmt(q['t']), 'timeSec': q['t'], 'answerTimeSec': q.get('tAns') or q['t'],
                'image': image,
                'question': q['question'],
                'answers': [{'n': k + 1, 'text': a} for k, a in enumerate(q['answers'])],
                'correct': sorted(q['correct']), 'explanation': q['explanation'], 'topic': q['topic'],
            })

    # Series of 40: questions in video order, cut in blocks of 40; the last block is completed with older questions.
    rnd = random.Random(42)
    series = []
    for k in range(0, len(questions), SERIES_SIZE):
        block = questions[k:k + SERIES_SIZE]
        if len(block) < SERIES_SIZE:
            if series:  # too small for its own series: complete it with questions from other series
                pool = [q for q in questions if q not in block]
                block = block + rnd.sample(pool, SERIES_SIZE - len(block))
        nums = sorted({q['video'] for q in block if q in questions[k:k + SERIES_SIZE]}, key=lambda x: int(x[1:]) if x[1:].isdigit() else 0)
        series.append({'id': f's{len(series) + 1:02d}', 'title': f'السلسلة {len(series) + 1}',
                       'videos': nums, 'questions': [q['id'] for q in block]})

    # Our own questions (tools/original): their own series, after the video series.
    originals = []
    orig_file = HERE.parent / 'original' / 'questions.json'
    if orig_file.exists():
        for i, q in enumerate(json.loads(orig_file.read_text(encoding='utf-8')), 1):
            assert q['topic'] in CAT_IDS, q['id']
            assert q['correct'] and all(1 <= n <= len(q['answers']) for n in q['correct']), q['id']
            sketch = APP / 'assets' / 'original' / f"{q['id']}.svg"
            image = q.get('image') or (f"assets/original/{q['id']}.svg" if q.get('photo') and sketch.exists() else None)
            item = {
                'id': f"o-{q['id']}", 'video': None, 'n': i, 'time': '', 'timeSec': 0, 'answerTimeSec': 0,
                'image': image,
                'question': q['question'],
                'answers': [{'n': k + 1, 'text': a} for k, a in enumerate(q['answers'])],
                'correct': sorted(q['correct']), 'explanation': q['explanation'], 'topic': q['topic'],
            }
            if q.get('signs'):  # official sign image(s) from app/assets/signs, by id
                item['signIds'] = q['signs']
            if q.get('photo'):
                item['photo'] = q['photo']
                item['placeholder'] = not q.get('image')  # still the sketch: the app shows the photo brief
            originals.append(item)
    for k in range(0, len(originals), SERIES_SIZE):
        block = originals[k:k + SERIES_SIZE]
        if len(block) < SERIES_SIZE:
            block = block + rnd.sample(questions, SERIES_SIZE - len(block))
        series.append({'id': f's{len(series) + 1:02d}', 'title': f'السلسلة {len(series) + 1}', 'videos': [],
                       'questions': [q['id'] for q in block]})
    questions = questions + originals

    data = {'version': 2, 'passMark': 32, 'examSize': SERIES_SIZE,
            'categories': [{'id': i, 'title': t, 'fr': f} for i, t, f in CATEGORIES],
            'videos': vids, 'questions': questions, 'series': series}
    raw = json.dumps(data, ensure_ascii=False, indent=1)
    (APP / 'data' / 'series.json').write_text(raw, encoding='utf-8')
    (APP / 'data' / 'series.js').write_text('// AUTO-GENERATED from series.json by tools/youtube/build-series.py - do not edit by hand\n'
                                             f'window.PERMIS_DATA = {raw};\n', encoding='utf-8')
    by_cat = {c[0]: sum(1 for q in questions if q['topic'] == c[0]) for c in CATEGORIES}
    print(f'{len(vids)} videos, {len(originals)} original, {len(questions)} questions, {len(series)} series; {len(pending)} questions wait for their slide image')
    print('per category:', by_cat)


if __name__ == '__main__':
    main()
