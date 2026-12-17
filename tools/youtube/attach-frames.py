#!/usr/bin/env python3
"""Attaches slide images to the curated questions, from the video files you downloaded (YouTube Studio).

1. Put the MP4 files in  <project>/videos/  (any names; matched to the videos by the series number "65".."83"
   found in the file name, or by the YouTube id if the file name contains it).
2. Run:  python3 tools/youtube/attach-frames.py
   -> grabs, for every question, a frame a few seconds before the answer is spoken (the question slide),
      reads it with OCR to double-check, writes "frame" into curated/<id>.json
3. Rebuild the app data:  python3 tools/youtube/build-series.py
Questions marked needsImage/verify then enter the series automatically.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
VIDEOS_DIR = ROOT / 'videos'
OUT = HERE / 'out' / 'slides'


def build_tools():
    for name in ('frames', 'ocr'):
        if not (HERE / name).exists():
            subprocess.run(['swiftc', '-O', str(HERE / f'{name}.swift'), '-o', str(HERE / name)], check=True)


def number_of(title):
    m = re.findall(r'(\d{2,3})\s*$', title.strip()) or re.findall(r'رقم\s*(\d{2,3})', title)
    return m[-1] if m else None


def find_file(video, files):
    for f in files:
        if video['id'] in f.name:
            return f
    num = number_of(video['title'])
    if num:
        for f in files:
            if re.search(rf'(?<!\d){num}(?!\d)', f.stem):
                return f
    return None


def main():
    files = [p for p in VIDEOS_DIR.glob('*') if p.suffix.lower() in ('.mp4', '.mov', '.m4v', '.webm', '.mkv')] if VIDEOS_DIR.exists() else []
    if not files:
        sys.exit(f'No video files in {VIDEOS_DIR}')
    build_tools()
    videos = json.loads((HERE / 'out' / 'videos.json').read_text())
    for v in videos:
        cur = HERE / 'curated' / f"{v['id']}.json"
        if not cur.exists():
            continue
        f = find_file(v, files)
        if not f:
            print('no file for', v['title'][:60]); continue
        qs = json.loads(cur.read_text(encoding='utf-8'))
        todo = [q for q in qs if not q.get('frame') and not q.get('skip')]
        if not todo:
            continue
        out = OUT / v['id']
        specs = []
        for q in todo:
            t = max(q['t'] + 4, (q.get('tAns') or q['t'] + 10) - 5)  # slide is on screen while the question is read
            specs.append(f"q{q['idx']:02d}={t}")
        subprocess.run([str(HERE / 'frames'), str(f), str(out), *specs], check=True, capture_output=True)
        imgs = [out / f"q{q['idx']:02d}.jpg" for q in todo]
        ocr = json.loads(subprocess.run([str(HERE / 'ocr'), *map(str, [p for p in imgs if p.exists()])],
                                        capture_output=True, text=True, check=True).stdout or '{}')
        for q, p in zip(todo, imgs):
            if not p.exists():
                continue
            text = ' '.join(l.split('|', 2)[2] for l in ocr.get(str(p), []))
            q['frame'] = str(p.relative_to(HERE))
            q['slideText'] = text[:400]  # keep for review (compare with the written question)
        cur.write_text(json.dumps(qs, ensure_ascii=False, indent=1), encoding='utf-8')
        print(f"{v['id']}: {sum(1 for p in imgs if p.exists())} frames attached from {f.name}")


if __name__ == '__main__':
    main()
