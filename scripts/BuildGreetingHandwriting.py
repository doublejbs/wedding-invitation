"""Tidy the greeting handwriting and cut it out (docs/SectionsSpec.md 2-1).

Usage: python3 scripts/BuildGreetingHandwriting.py [source.png] [output.png] [preview.png]
Defaults: docs/cover-studies/handwriting-source/greeting-original.png -> docs/cover-studies/illustrations/greeting.png
Needs numpy, scipy and Pillow.

The letters keep their shapes. Each line is straightened, the words of a line share one middle line (a period sits
on the bottom instead), the gaps between words and between lines are made even, the stroke edges are smoothed,
and the paper is cut away: ink colour #161616 on a transparent background.
"""
import pathlib
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

STUDIES = pathlib.Path(__file__).resolve().parent.parent / 'docs' / 'cover-studies'
ARGS = sys.argv[1:] + [None] * 3
SRC = ARGS[0] or STUDIES / 'handwriting-source' / 'greeting-original.png'
OUT = ARGS[1] or STUDIES / 'illustrations' / 'greeting.png'
PREVIEW = ARGS[2]
im = Image.open(SRC).convert('RGBA')
bg = Image.new('RGBA', im.size, (255, 255, 255, 255)); bg.alpha_composite(im)
g = np.asarray(bg.convert('L')).astype(np.float32) / 255.0
ink = np.clip((0.85 - g) / 0.6, 0, 1)            # 0 paper .. 1 ink, keeps antialiasing
mask = ink > 0.35

# 1. lines: the 5 deepest valleys of the smoothed horizontal projection split the 6 lines
rows = ndimage.uniform_filter1d(mask.sum(1).astype(float), 21)
ys = np.nonzero(rows > 1)[0]
top, bottom = ys.min(), ys.max()
cands = [y for y in range(top + 40, bottom - 40) if rows[y] == rows[y - 30:y + 31].min()]
cands.sort(key=lambda y: rows[y])
cuts = []
for y in cands:
    if all(abs(y - c) > 80 for c in cuts): cuts.append(y)
    if len(cuts) == 5: break
cuts.sort()
edges = [top] + cuts + [bottom + 1]
merged = list(zip(edges[:-1], edges[1:]))
print('lines', len(merged), merged)

def best_angle(a):
    best, bestv = 0, -1
    for ang in np.arange(-4, 4.01, 0.25):
        r = ndimage.rotate(a, ang, reshape=True, order=1)
        v = np.var(r.sum(1))
        if v > bestv: best, bestv = ang, v
    return best

def crop(a):
    ys, xs = np.nonzero(a > 0.05)
    return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]

lines = []
for (y0, y1) in merged:
    a = ink[y0:y1].copy()
    # drop bits of the neighbouring lines that reach over the cut
    lab, n = ndimage.label(a > 0.3)
    if n:
        sizes = ndimage.sum(a > 0.3, lab, range(1, n + 1))
        for i in range(1, n + 1):
            ys_i = np.nonzero(lab == i)[0]
            if (ys_i.min() == 0 or ys_i.max() == a.shape[0] - 1) and sizes[i - 1] < 40: a[lab == i] = 0
    ang = best_angle(a)
    a = ndimage.rotate(a, ang, reshape=True, order=1)
    # drop specks left of the line's first real stroke (a period of the line above that fell over the cut)
    lab, n = ndimage.label(a > 0.3)
    if n:
        sizes = ndimage.sum(a > 0.3, lab, range(1, n + 1))
        big = [i + 1 for i in range(n) if sizes[i] >= 300]
        first_x = min(np.nonzero(lab == i)[1].min() for i in big)
        for i in range(1, n + 1):
            if sizes[i - 1] < 300 and np.nonzero(lab == i)[1].max() < first_x and np.nonzero(lab == i)[0].min() > a.shape[0] * 0.6:
                a[lab == i] = 0
    a = crop(a)
    # 2. words: split on wide vertical gaps
    cols = (a > 0.3).sum(0) > 0
    words, s, gap = [], None, 0
    for x, v in enumerate(list(cols) + [False] * 40):
        if v:
            if s is None: s = x
            gap = 0; e = x
        elif s is not None:
            gap += 1
            if gap >= 28: words.append((s, e + 1)); s = None
    pieces = []
    for (x0, x1) in words:
        w = a[:, x0:x1]
        ys = np.nonzero((w > 0.3).sum(1))[0]
        top = ys.min()
        w = w[top:ys.max() + 1]
        pieces.append((w, top))
    print('angle %.2f words %d' % (ang, len(pieces)))
    lines.append(pieces)

# 3. lay out: words centred on one middle line, even word gaps, even line gaps
WORD_GAP = 46
LINE_GAP = 70
line_imgs = []
for pieces in lines:
    h = max(p.shape[0] for p, _ in pieces)
    big = [p for p, _ in pieces if p.shape[0] > h * 0.3]
    base = max(p.shape[0] for p in big)
    gaps = [WORD_GAP if p.shape[0] > h * 0.3 else 8 for p, _ in pieces[1:]]
    w = sum(p.shape[1] for p, _ in pieces) + sum(gaps)
    canvas = np.zeros((h, w), np.float32)
    x = 0
    for k, (p, _) in enumerate(pieces):
        if k:
            x += gaps[k - 1] - WORD_GAP
        # words share one middle line; a period sits on the bottom of the line instead
        y = (h - p.shape[0]) // 2 if p.shape[0] > h * 0.3 else (h + base) // 2 - p.shape[0] - 4
        canvas[y:y + p.shape[0], x:x + p.shape[1]] = np.maximum(canvas[y:y + p.shape[0], x:x + p.shape[1]], p)
        x += p.shape[1] + WORD_GAP
    line_imgs.append(canvas)

H = max(l.shape[0] for l in line_imgs)
W = max(l.shape[1] for l in line_imgs)
total_h = H * len(line_imgs) + LINE_GAP * (len(line_imgs) - 1)
page = np.zeros((total_h, W), np.float32)
for i, l in enumerate(line_imgs):
    y = i * (H + LINE_GAP) + (H - l.shape[0]) // 2
    x = (W - l.shape[1]) // 2
    page[y:y + l.shape[0], x:x + l.shape[1]] = np.maximum(page[y:y + l.shape[0], x:x + l.shape[1]], l)

# 4. smooth the stroke edges: slight blur, then a soft curve back to crisp ink
page = ndimage.gaussian_filter(page, 0.9)
page = np.clip((page - 0.18) / 0.5, 0, 1)
pad = 12
page = np.pad(page, pad)
alpha = (page * 255).astype(np.uint8)
rgba = np.zeros(page.shape + (4,), np.uint8)
rgba[..., 0] = rgba[..., 1] = rgba[..., 2] = 0x16
rgba[..., 3] = alpha
Image.fromarray(rgba, 'RGBA').save(OUT, optimize=True)
if PREVIEW:
    prev = Image.new('RGBA', (page.shape[1], page.shape[0]), (251, 251, 248, 255))
    prev.alpha_composite(Image.fromarray(rgba, 'RGBA'))
    prev.convert('RGB').save(PREVIEW)
print('out', page.shape)
