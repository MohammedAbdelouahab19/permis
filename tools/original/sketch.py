#!/usr/bin/env python3
"""Draws a simple top-down placeholder sketch for every original question that needs a photo.

Reads  questions.json  (questions with a "photo" brief)
Writes ../../app/assets/original/<id>.svg  (640x360, same 16:9 frame as the question images)
       PHOTOS.md                           (shoot list: what to photograph for each question)

The sketches only show what the photo is about; replace each one with a real photo later
(put the photo's path in "image" in questions.json and it wins over the sketch).
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'app' / 'assets' / 'original'
W, H = 640, 360

YOU, OTHER, GREY, TRUCK = '#2448b8', '#e03131', '#868e96', '#f08c00'


# ---------------- primitives ----------------
def frame(body, night=False, fog=False, sky=None):
    bg = '#1b2333' if night else '#cfe3b4'
    over = '<rect width="640" height="360" fill="#f1f3f5" opacity=".62"/>' if fog else ''
    tint = f'<rect width="640" height="360" fill="{sky}" opacity=".25"/>' if sky else ''
    badge = ('<g font-family="Tahoma, Arial, sans-serif" font-size="14" font-weight="700">'
             '<rect x="10" y="10" width="148" height="28" rx="14" fill="#000" opacity=".55"/>'
             '<text x="84" y="29" fill="#fff" text-anchor="middle">سكيتش · صورة مؤقتة</text></g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">'
            f'<rect width="{W}" height="{H}" fill="{bg}"/>{tint}{body}{over}{badge}</svg>')


def road_v(x=320, w=140, y0=0, y1=360, line='broken', night=False):
    c = '#3b4252' if night else '#5f6672'
    s = f'<rect x="{x - w / 2}" y="{y0}" width="{w}" height="{y1 - y0}" fill="{c}"/>'
    return s + center_v(x, y0, y1, line)


def road_h(y=180, h=120, x0=0, x1=640, line='broken', night=False):
    c = '#3b4252' if night else '#5f6672'
    s = f'<rect x="{x0}" y="{y - h / 2}" width="{x1 - x0}" height="{h}" fill="{c}"/>'
    return s + center_h(y, x0, x1, line)


def center_v(x, y0, y1, line):
    if line == 'solid':
        return f'<line x1="{x}" y1="{y0}" x2="{x}" y2="{y1}" stroke="#fff" stroke-width="4"/>'
    if line == 'broken':
        return f'<line x1="{x}" y1="{y0}" x2="{x}" y2="{y1}" stroke="#fff" stroke-width="4" stroke-dasharray="22 18"/>'
    if line == 'mixed':  # broken on the right (our lane, x > center), solid on the left
        return (f'<line x1="{x - 4}" y1="{y0}" x2="{x - 4}" y2="{y1}" stroke="#fff" stroke-width="3"/>'
                f'<line x1="{x + 4}" y1="{y0}" x2="{x + 4}" y2="{y1}" stroke="#fff" stroke-width="3" stroke-dasharray="22 18"/>')
    return ''


def center_h(y, x0, x1, line):
    if line == 'solid':
        return f'<line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="#fff" stroke-width="4"/>'
    if line == 'broken':
        return f'<line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="#fff" stroke-width="4" stroke-dasharray="22 18"/>'
    return ''


def cross(line='broken', night=False):
    c = '#3b4252' if night else '#5f6672'
    return (road_v(line=line, night=night) + road_h(line=line, night=night)
            + f'<rect x="250" y="110" width="140" height="140" fill="{c}"/>')


def tee(night=False):  # main road horizontal, our road coming from the bottom
    c = '#5f6672'
    return road_h() + road_v(y0=240, y1=360) + f'<rect x="250" y="110" width="140" height="140" fill="{c}"/><line x1="250" y1="246" x2="390" y2="246" stroke="#fff" stroke-width="5"/>'


def car(x, y, angle=0, color=OTHER, label=None, w=38, h=66, beams=False, rear_lights=False, reverse=False, blink=None):
    """angle 0 = heading up. label is drawn above (not rotated)."""
    parts = []
    if beams:
        parts.append(f'<polygon points="{-w / 2 + 4},{-h / 2} {w / 2 - 4},{-h / 2} {w / 2 + 70},{-h / 2 - 190} {-w / 2 - 70},{-h / 2 - 190}" fill="#ffe066" opacity=".28"/>')
    parts.append(f'<rect x="{-w / 2}" y="{-h / 2}" width="{w}" height="{h}" rx="9" fill="{color}" stroke="#111" stroke-opacity=".35"/>')
    parts.append(f'<rect x="{-w / 2 + 5}" y="{-h / 2 + 10}" width="{w - 10}" height="14" rx="4" fill="#d0ebff" opacity=".9"/>')
    parts.append(f'<rect x="{-w / 2 + 5}" y="{h / 2 - 18}" width="{w - 10}" height="10" rx="3" fill="#d0ebff" opacity=".7"/>')
    if rear_lights or reverse:
        col = '#fff' if reverse else '#ff2b2b'
        parts.append(f'<circle cx="{-w / 2 + 6}" cy="{h / 2 - 3}" r="5" fill="{col}"/><circle cx="{w / 2 - 6}" cy="{h / 2 - 3}" r="5" fill="{col}"/>')
    if blink:  # 'left', 'right' or 'both' (hazard lights)
        for bx in ([-w / 2, w / 2] if blink == 'both' else [-w / 2 if blink == 'left' else w / 2]):
            parts.append(f'<circle cx="{bx}" cy="{-h / 2 + 6}" r="6" fill="#ffb300"/><circle cx="{bx}" cy="{h / 2 - 6}" r="6" fill="#ffb300"/>')
    g = f'<g transform="translate({x} {y}) rotate({angle})">{"".join(parts)}</g>'
    if label:
        g += tag(x, y - h / 2 - 14 if angle in (0, 180) else y - w / 2 - 16, label, color)
    return g


def truck(x, y, angle=0, label=None):
    g = (f'<g transform="translate({x} {y}) rotate({angle})">'
         f'<rect x="-22" y="-60" width="44" height="120" rx="6" fill="{TRUCK}" stroke="#111" stroke-opacity=".35"/>'
         f'<rect x="-22" y="-60" width="44" height="30" rx="6" fill="#d9480f"/></g>')
    return g + (tag(x, y - 74, label, TRUCK) if label else '')


def ambulance(x, y, angle=0):
    return (f'<g transform="translate({x} {y}) rotate({angle})">'
            '<rect x="-21" y="-38" width="42" height="76" rx="8" fill="#fff" stroke="#111" stroke-opacity=".4"/>'
            '<rect x="-4" y="-12" width="8" height="26" fill="#e03131"/><rect x="-13" y="-3" width="26" height="8" fill="#e03131"/>'
            '<rect x="-14" y="-34" width="28" height="7" rx="3" fill="#1c7ed6"/></g>'
            f'<circle cx="{x}" cy="{y}" r="58" fill="none" stroke="#1c7ed6" stroke-width="3" stroke-dasharray="6 8" opacity=".7"/>')


def bike(x, y, label=None):
    g = (f'<g transform="translate({x} {y})"><rect x="-4" y="-22" width="8" height="44" rx="4" fill="#212529"/>'
         '<circle cx="0" cy="-4" r="9" fill="#12b886"/></g>')
    return g + (tag(x, y - 36, label, '#12b886') if label else '')


def person(x, y):
    return f'<g transform="translate({x} {y})"><circle r="9" fill="#f59f00"/><circle r="4" fill="#5c3c00"/></g>'


def arrow(d, color='#fff', dash=True):
    da = 'stroke-dasharray="10 8"' if dash else ''
    return (f'<path d="{d}" fill="none" stroke="{color}" stroke-width="5" stroke-linecap="round" {da} marker-end="url(#ah)"/>'
            f'<defs><marker id="ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">'
            f'<path d="M0 0 10 5 0 10z" fill="{color}"/></marker></defs>')


def tag(x, y, text, color):
    wd = 12 + 9 * len(text)
    return (f'<g font-family="Tahoma, Arial, sans-serif" font-size="15" font-weight="700">'
            f'<rect x="{x - wd / 2}" y="{y - 13}" width="{wd}" height="24" rx="12" fill="{color}"/>'
            f'<text x="{x}" y="{y + 4}" fill="#fff" text-anchor="middle">{text}</text></g>')


def zebra(x0, y0, w, h, vertical_stripes=True, n=7):
    s = ''
    if vertical_stripes:
        step = w / (2 * n - 1)
        for i in range(n):
            s += f'<rect x="{x0 + 2 * i * step}" y="{y0}" width="{step}" height="{h}" fill="#fff"/>'
    else:
        step = h / (2 * n - 1)
        for i in range(n):
            s += f'<rect x="{x0}" y="{y0 + 2 * i * step}" width="{w}" height="{step}" fill="#fff"/>'
    return s


def post(x, y, top):
    return f'<line x1="{x}" y1="{top}" x2="{x}" y2="{y}" stroke="#495057" stroke-width="5"/>'


def sign_stop(x, y, r=34):
    import math
    pts = ' '.join(f'{x + r * math.cos(math.radians(22.5 + 45 * i)):.1f},{y + r * math.sin(math.radians(22.5 + 45 * i)):.1f}' for i in range(8))
    return (post(x, y + r + 40, y) + f'<polygon points="{pts}" fill="#e03131" stroke="#fff" stroke-width="4"/>'
            f'<text x="{x}" y="{y + 7}" fill="#fff" font-family="Arial" font-weight="900" font-size="{r * .55:.0f}" text-anchor="middle">STOP</text>')


def sign_yield(x, y, s=70):
    h = s * .87
    return (post(x, y + h / 2 + 40, y) + f'<polygon points="{x - s / 2},{y - h / 2} {x + s / 2},{y - h / 2} {x},{y + h / 2}" fill="#fff" stroke="#e03131" stroke-width="9" stroke-linejoin="round"/>')


def sign_priority(x, y, s=60, end=False):
    d = s / 2
    bar = f'<line x1="{x - d * .7}" y1="{y + d * .7}" x2="{x + d * .7}" y2="{y - d * .7}" stroke="#212529" stroke-width="7"/>' if end else ''
    inner = '#e9ecef' if end else '#fcc419'
    return (post(x, y + d + 40, y) + f'<polygon points="{x},{y - d} {x + d},{y} {x},{y + d} {x - d},{y}" fill="#fff" stroke="#adb5bd" stroke-width="2"/>'
            f'<polygon points="{x},{y - d * .62} {x + d * .62},{y} {x},{y + d * .62} {x - d * .62},{y}" fill="{inner}"/>{bar}')


def sign_round(x, y, r=34, slashes=1):
    sl = f'<line x1="{x - r * .62}" y1="{y - r * .62}" x2="{x + r * .62}" y2="{y + r * .62}" stroke="#e03131" stroke-width="8"/>'
    if slashes == 2:
        sl += f'<line x1="{x + r * .62}" y1="{y - r * .62}" x2="{x - r * .62}" y2="{y + r * .62}" stroke="#e03131" stroke-width="8"/>'
    return post(x, y + r + 40, y) + f'<circle cx="{x}" cy="{y}" r="{r}" fill="#1c7ed6" stroke="#e03131" stroke-width="8"/>{sl}'


def sign_priority_oncoming(x, y, s=66):
    d = s / 2
    return (post(x, y + d + 40, y) + f'<rect x="{x - d}" y="{y - d}" width="{s}" height="{s}" rx="6" fill="#1c7ed6" stroke="#fff" stroke-width="3"/>'
            f'<path d="M{x - 9} {y + d - 10} v-30 h-9 l18 -18 l18 18 h-9 v30z" fill="#fff" transform="translate(-12 0)"/>'
            f'<path d="M{x + 19} {y - d + 12} v16 h6 l-11 12 l-11 -12 h6 v-16z" fill="#e03131"/>')


def sign_bus(x, y, s=62):
    d = s / 2
    return (post(x, y + d + 40, y) + f'<rect x="{x - d}" y="{y - d}" width="{s}" height="{s}" rx="6" fill="#1c7ed6" stroke="#fff" stroke-width="3"/>'
            f'<text x="{x}" y="{y + 8}" fill="#fff" font-family="Arial" font-weight="900" font-size="20" text-anchor="middle">BUS</text>')


def light_pole(x, y, color):
    cols = {'red': ('#ff3b3b', '#3a3a3a', '#3a3a3a'), 'green': ('#3a3a3a', '#3a3a3a', '#2fe36b')}[color]
    return (post(x, y + 90, y) + f'<rect x="{x - 15}" y="{y - 40}" width="30" height="80" rx="8" fill="#212529"/>'
            + ''.join(f'<circle cx="{x}" cy="{y - 24 + 24 * i}" r="9" fill="{c}"/>' for i, c in enumerate(cols)))


def officer(x, y):
    return (f'<g transform="translate({x} {y})"><circle r="14" fill="#1c3f94"/><circle r="7" fill="#f1f3f5"/>'
            '<line x1="10" y1="-4" x2="40" y2="-26" stroke="#1c3f94" stroke-width="7" stroke-linecap="round"/></g>'
            + tag(x, y - 30, 'الشرطي', '#1c3f94'))


# ---------------- scenes (one per question with a photo brief) ----------------
SCENES = {
    'p01': lambda: frame(cross() + car(350, 300, 0, YOU, 'أنت') + car(560, 150, -90, OTHER) + arrow('M590 150 H450', '#ffd43b')),
    'p02': lambda: frame(cross() + car(350, 300, 0, YOU, 'أنت') + car(80, 210, 90, OTHER) + arrow('M350 250 V120', '#ffd43b')),
    'p03': lambda: frame(tee() + car(350, 310, 0, YOU, 'أنت') + sign_stop(440, 250) + car(560, 150, -90, GREY) + car(90, 210, 90, GREY)),
    'p04': lambda: frame(tee() + car(350, 310, 0, YOU, 'أنت') + sign_yield(440, 255) + '<line x1="250" y1="246" x2="390" y2="246" stroke="#5f6672" stroke-width="5"/><line x1="320" y1="246" x2="390" y2="246" stroke="#fff" stroke-width="5" stroke-dasharray="10 8"/>'),
    'p05': lambda: frame(road_v() + car(350, 280, 0, YOU, 'أنت') + sign_priority(450, 150, 76, end=True)),
    'p06': lambda: frame(cross() + car(350, 300, 0, YOU, 'أنت') + light_pole(420, 290, 'green') + ambulance(90, 210, 90) + arrow('M140 210 H520', '#74c0fc')),
    'p08': lambda: frame(cross() + car(350, 300, 0, YOU, 'أنت', blink='left') + car(290, 60, 180, OTHER) + arrow('M350 250 Q350 160 260 150', '#ffd43b') + arrow('M290 100 V330', '#ff8787')),
    'p09': lambda: frame(road_h(170) + f'<rect x="250" y="230" width="140" height="130" fill="#adb5bd"/><text x="320" y="345" font-family="Tahoma" font-size="16" font-weight="700" text-anchor="middle" fill="#343a40">باركينغ</text>'
                         + car(320, 285, 0, YOU, 'أنت') + car(90, 200, 90, OTHER) + car(560, 140, -90, GREY)),
    'p10': lambda: frame('<circle cx="320" cy="180" r="150" fill="#5f6672"/><circle cx="320" cy="180" r="62" fill="#8ce99a" stroke="#fff" stroke-width="5"/>'
                         + road_v(y0=300, y1=360, line=None) + car(350, 335, 0, YOU, 'أنت') + sign_yield(440, 300, 54)
                         + car(400, 210, -40, OTHER) + car(230, 140, 140, GREY) + arrow('M410 140 A100 100 0 0 0 250 110', '#ffd43b')),

    't01': lambda: frame(road_v(line='solid') + car(350, 300, 0, YOU, 'أنت') + truck(350, 140)),
    't02': lambda: frame(road_v(line='mixed') + car(350, 300, 0, YOU, 'أنت') + car(350, 150, 0, GREY) + tag(470, 70, 'متقطع من جهتك', '#2b8a3e')),
    't03': lambda: frame(road_v() + car(334, 140, -10, OTHER, blink='left') + car(360, 300, 0, YOU, 'أنت') + arrow('M375 250 Q378 150 372 60', '#ffd43b')),
    't04': lambda: frame('<path d="M0 360 Q320 40 640 360Z" fill="#a9c98a"/>' + road_v(w=120, y0=70, line='broken') + '<rect x="0" y="0" width="640" height="80" fill="#cfe3b4"/>'
                         + '<path d="M0 95 Q320 40 640 95" fill="none" stroke="#7a9a5a" stroke-width="4" stroke-dasharray="4 6"/>'
                         + car(350, 300, 0, YOU, 'أنت') + car(350, 170, 0, GREY) + tag(320, 40, 'ما كيبانش شنو مور القمة', '#495057')),
    't07': lambda: frame(road_v() + zebra(250, 110, 140, 46) + car(350, 300, 0, YOU, 'أنت') + car(350, 205, 0, GREY) + person(232, 133)),
    't08': lambda: frame(road_v(w=120) + truck(350, 140) + car(350, 300, 0, YOU, 'أنت') + car(290, 90, 180, OTHER) + arrow('M290 140 V320', '#ff8787')),
    't09': lambda: frame(road_v(w=90, line=None) + '<rect x="275" y="80" width="90" height="140" fill="#868e96"/><text x="320" y="72" font-family="Tahoma" font-size="15" font-weight="700" text-anchor="middle">ممر ضيق</text>'
                         + car(335, 300, 0, YOU, 'أنت') + sign_priority_oncoming(440, 260)),

    'k02': lambda: frame(road_v() + sign_round(440, 150, 40, 1) + car(410, 260, 0, GREY)),
    'k03': lambda: frame(road_v() + sign_round(440, 150, 40, 2)),
    'k04': lambda: frame(road_v() + zebra(250, 150, 140, 60) + car(350, 180, 0, OTHER) + person(232, 180) + tag(350, 120, 'ممنوع', '#e03131')),
    'k05': lambda: frame(road_v() + '<rect x="390" y="60" width="18" height="240" fill="#ffd43b" opacity=".85"/>' + sign_bus(450, 120) + car(365, 210, 0, YOU, 'أنت')),
    'k06': lambda: frame(road_v(w=200) + car(390, 90, 0, GREY) + car(390, 190, 0, GREY) + car(390, 300, 0, YOU, 'أنت') + car(250, 120, 180, OTHER) + tag(520, 40, 'جهة اليمين', '#2b8a3e')),
    'k07': lambda: frame(road_v() + '<rect x="390" y="100" width="250" height="130" fill="#ced4da"/><rect x="395" y="125" width="20" height="80" fill="#495057"/><text x="520" y="172" font-family="Tahoma" font-size="18" font-weight="700" text-anchor="middle" fill="#343a40">كراج</text>'
                         + car(372, 165, 0, OTHER) + tag(372, 105, 'ممنوع', '#e03131')),
    'k08': lambda: frame('<path d="M320 360 V230 Q320 120 640 100" fill="none" stroke="#5f6672" stroke-width="140"/><path d="M320 360 V230 Q320 120 640 100" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="22 18"/>'
                         + '<rect x="420" y="0" width="220" height="80" fill="#8ab06a"/>' + car(370, 230, 0, YOU, 'أنت', blink='both')),
    'k10': lambda: frame(road_v(w=200) + car(390, 160, 0, YOU, 'أنت') + '<rect x="350" y="150" width="20" height="5" fill="#2448b8" transform="rotate(-50 370 152)"/>' + bike(410, 300, 'بشكليط') + arrow('M410 270 V100', '#63e6be')),

    'l01': lambda: frame(road_v(night=True) + car(350, 300, 0, YOU, 'أنت', beams=True) + car(290, 70, 180, OTHER, beams=True), night=True),
    'l02': lambda: frame(road_v(night=True) + car(350, 300, 0, YOU, 'أنت', beams=True) + car(350, 150, 0, GREY, rear_lights=True), night=True),
    'l03': lambda: frame(road_v() + '<path d="M220 0 V150 A100 100 0 0 1 420 150 V0Z" fill="#343a40"/><path d="M250 150 A70 70 0 0 1 390 150 V0 H250Z" fill="#212529"/>' + car(350, 290, 0, YOU, 'أنت', beams=True)),
    'l04': lambda: frame(road_v() + car(350, 120, 0, GREY, rear_lights=True) + car(350, 300, 0, YOU, 'أنت', beams=True), fog=True),
    'l05': lambda: frame(road_v(night=True) + car(350, 300, 0, YOU, 'أنت') + car(290, 120, 180, OTHER, beams=True)
                         + '<circle cx="290" cy="170" r="90" fill="#fff9db" opacity=".45"/>', night=True),
    'l09': lambda: frame('<circle cx="320" cy="40" r="60" fill="#ffd43b"/><circle cx="320" cy="40" r="110" fill="#ffe066" opacity=".35"/>' + road_v(y0=80) + car(350, 290, 0, YOU, 'أنت'), sky='#ffa94d'),

    # --- signs we have no official image for ---
    's04': lambda: frame(road_v(x=260) + '<line x1="20" y1="70" x2="620" y2="70" stroke="#495057" stroke-width="6"/><line x1="20" y1="60" x2="620" y2="60" stroke="#495057" stroke-width="3"/>'
                         + ''.join(f'<g transform="translate({x} {y})"><line x1="0" y1="0" x2="0" y2="60" stroke="#495057" stroke-width="4"/>'
                                   f'<rect x="-14" y="-110" width="28" height="110" rx="3" fill="#fff" stroke="#adb5bd"/>'
                                   + ''.join(f'<rect x="-14" y="{-104 + 24 * k}" width="28" height="12" fill="#e03131" transform="skewY(-25)"/>' for k in range(n)) + '</g>'
                                   for x, y, n in [(390, 300, 3), (460, 220, 2), (520, 150, 1)])
                         + car(280, 300, 0, YOU, 'أنت') + tag(470, 330, '150 م · 100 م · 50 م', '#e03131')),
    's31': lambda: frame(road_v(x=240) + '<g transform="translate(450 190)"><rect x="-55" y="-20" width="110" height="140" rx="8" fill="#fff" stroke="#adb5bd" stroke-width="3"/>'
                         '<path d="M-55 -20 v-30 a55 55 0 0 1 110 0 v30z" fill="#e03131"/><text x="0" y="-22" fill="#fff" font-family="Arial" font-weight="900" font-size="26" text-anchor="middle">N 1</text>'
                         '<text x="0" y="40" fill="#212529" font-family="Arial" font-weight="800" font-size="30" text-anchor="middle">45</text>'
                         '<text x="0" y="78" fill="#495057" font-family="Arial" font-size="18" text-anchor="middle">km</text></g>'),
    's33': lambda: frame(road_v(x=200) + '<g transform="translate(450 170)" font-family="Tahoma, Arial" font-weight="700"><line x1="0" y1="80" x2="0" y2="180" stroke="#495057" stroke-width="6"/>'
                         '<rect x="-150" y="-90" width="300" height="170" rx="10" fill="#1c63b8" stroke="#fff" stroke-width="5"/>'
                         '<text x="125" y="-40" fill="#fff" font-size="26" text-anchor="end">الرباط</text><text x="-125" y="-40" fill="#fff" font-size="26">45</text>'
                         '<text x="125" y="10" fill="#fff" font-size="26" text-anchor="end">مكناس</text><text x="-125" y="10" fill="#fff" font-size="26">160</text>'
                         '<text x="125" y="58" fill="#fff" font-size="26" text-anchor="end">فاس</text><text x="-125" y="58" fill="#fff" font-size="26">220</text></g>'),
    's34': lambda: frame('<rect x="140" y="0" width="360" height="360" fill="#5f6672"/>'
                         + ''.join(f'<line x1="{x}" y1="0" x2="{x}" y2="360" stroke="#fff" stroke-width="4" stroke-dasharray="22 18"/>' for x in (260, 380))
                         + '<line x1="140" y1="90" x2="500" y2="90" stroke="#fff" stroke-width="6"/>'
                         + arrow('M200 230 V150 Q200 130 180 130', '#fff', dash=False) + arrow('M320 230 V140', '#fff', dash=False) + arrow('M440 230 V150 Q440 130 460 130', '#fff', dash=False)
                         + car(440, 310, 0, YOU, 'أنت')),
    's39': lambda: frame(road_v() + car(350, 290, 0, YOU, 'أنت', blink='right') + person(420, 110) + '<g transform="translate(470 120)">'
                         '<line x1="0" y1="60" x2="0" y2="200" stroke="#495057" stroke-width="6"/><rect x="-26" y="-80" width="52" height="140" rx="10" fill="#212529"/>'
                         '<circle cx="0" cy="-50" r="17" fill="#ff3b3b"/><circle cx="0" cy="-8" r="17" fill="#3a3a3a"/><circle cx="0" cy="34" r="17" fill="#3a3a3a"/>'
                         '<rect x="26" y="14" width="44" height="44" rx="8" fill="#212529"/><path d="M36 36 h18 m-7 -9 l9 9 l-9 9" stroke="#2fe36b" stroke-width="5" fill="none" stroke-linecap="round"/></g>'),
}


def main():
    qs = json.loads((HERE / 'questions.json').read_text(encoding='utf-8'))
    OUT.mkdir(parents=True, exist_ok=True)
    shoot = ['# Shoot list — tsawer dyal les questions originales', '',
             'Kol so2al 3ndo sketch mo2a9at f `app/assets/original/<id>.svg`. Mlli tsawer, 7ett tswira f `app/assets/original/<id>.jpg`',
             'w zid `"image": "assets/original/<id>.jpg"` f `tools/original/questions.json`, mn ba3d `python3 tools/youtube/build-series.py`.', '']
    made = 0
    for q in qs:
        if not q.get('photo'):
            continue
        assert q['id'] in SCENES, f"no sketch for {q['id']}"
        (OUT / f"{q['id']}.svg").write_text(SCENES[q['id']](), encoding='utf-8')
        shoot.append(f"- [ ] **{q['id']}** ({q['topic']}) — {q['photo']}  \n  _{q['question']}_")
        made += 1
    (HERE / 'PHOTOS.md').write_text('\n'.join(shoot) + '\n', encoding='utf-8')
    print(f'{made} sketches -> {OUT}')


if __name__ == '__main__':
    main()
