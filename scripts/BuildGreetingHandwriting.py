"""Tidy the greeting handwriting and cut it out (docs/SectionsSpec.md 2-1).

Usage: python3 scripts/BuildGreetingHandwriting.py [source.png] [output.png] [preview.png] [signature.png]
Defaults: docs/cover-studies/handwriting-source/greeting-original.png (+ signature-original.png)
          -> docs/cover-studies/illustrations/greeting.png
Needs numpy, scipy and Pillow.

The letters keep their shapes. Each line is straightened, the words of a line share one middle line (a period sits
on the bottom instead), the gaps between words and between lines are made even, the stroke edges are smoothed,
and the paper is cut away: ink colour #161616 on a transparent background.
The sign-off ("진용, 하림 드림", written separately) is tidied the same way, sized a little smaller than the body
words with the same stroke weight, and set right-aligned under the last line.
"""
import pathlib
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

STUDIES = pathlib.Path(__file__).resolve().parent.parent / 'docs' / 'cover-studies'
ARGS = sys.argv[1:] + [None] * 4
SRC = ARGS[0] or STUDIES / 'handwriting-source' / 'greeting-original.png'
OUT = ARGS[1] or STUDIES / 'illustrations' / 'greeting.png'
PREVIEW = ARGS[2]
SIGNATURE = ARGS[3] or STUDIES / 'handwriting-source' / 'signature-original.png'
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

# 3b. sign-off: words on one middle line, the comma on the bottom right after the first word, right-aligned
SIGN_RATIO = 0.85          # sign-off words a little smaller than the body words
SIGN_GAP = 110             # space above the sign-off (more than a line gap, so it reads as a sign-off)
body_h = float(np.median([p.shape[0] for pieces in lines for p, _ in pieces if p.shape[0] > 40]))

def stroke(a):
    m = a > 0.35
    d = ndimage.distance_transform_edt(m)
    return float(np.median(d[(d == ndimage.maximum_filter(d, 3)) & m]) * 2)

sim = Image.open(SIGNATURE).convert('RGBA')
sbg = Image.new('RGBA', sim.size, (255, 255, 255, 255)); sbg.alpha_composite(sim)
sink = crop(np.clip((0.85 - np.asarray(sbg.convert('L')).astype(np.float32) / 255.0) / 0.6, 0, 1))
cols = (sink > 0.3).sum(0) > 0
spieces, s0 = [], None
for x, v in enumerate(list(cols) + [False] * 40):
    if v:
        if s0 is None: s0 = x
        gap = 0; e = x
    elif s0 is not None:
        gap += 1
        if gap >= 25:
            w = sink[:, s0:e + 1]
            ys = np.nonzero((w > 0.3).sum(1))[0]
            spieces.append(w[ys.min():ys.max() + 1]); s0 = None
words_h = float(np.median([p.shape[0] for p in spieces if p.shape[0] > sink.shape[0] * 0.3]))
scale = body_h * SIGN_RATIO / words_h
spieces = [np.clip(ndimage.zoom(p, scale, order=1), 0, 1) for p in spieces]
# keep the pen weight of the body: a thinner sign-off stroke is thickened to the body's width
want = float(np.median([stroke(l) for l in line_imgs]))
have = float(np.median([stroke(p) for p in spieces if p.shape[0] > 10]))
if want - have >= 1.5:
    grow = int(round(want - have))
    spieces = [ndimage.grey_dilation(p, size=(grow, grow)) for p in spieces]
print('sign-off words %d scale %.2f stroke body %.1f sign %.1f' % (len(spieces), scale, want, have))
sh = max(p.shape[0] for p in spieces)
big_s = [p for p in spieces if p.shape[0] > sh * 0.3]
sbase = max(p.shape[0] for p in big_s)
sgaps = [WORD_GAP if p.shape[0] > sh * 0.3 else 8 for p in spieces[1:]]
sign = np.zeros((sh, sum(p.shape[1] for p in spieces) + sum(sgaps)), np.float32)
x = 0
for k, p in enumerate(spieces):
    small = p.shape[0] <= sh * 0.3
    if k and small:
        x += 8 - WORD_GAP
    y = (sh - p.shape[0]) // 2 if not small else min(sh - p.shape[0], (sh + sbase) // 2 - p.shape[0])
    sign[y:y + p.shape[0], x:x + p.shape[1]] = np.maximum(sign[y:y + p.shape[0], x:x + p.shape[1]], p)
    x += p.shape[1] + WORD_GAP

H = max(l.shape[0] for l in line_imgs)
W = max(l.shape[1] for l in line_imgs)
body_total = H * len(line_imgs) + LINE_GAP * (len(line_imgs) - 1)
total_h = body_total + SIGN_GAP + sign.shape[0]
page = np.zeros((total_h, W), np.float32)
for i, l in enumerate(line_imgs):
    y = i * (H + LINE_GAP) + (H - l.shape[0]) // 2
    x = (W - l.shape[1]) // 2
    page[y:y + l.shape[0], x:x + l.shape[1]] = np.maximum(page[y:y + l.shape[0], x:x + l.shape[1]], l)

# the sign-off ends where the widest body line ends
sx = W - sign.shape[1] - (W - max(l.shape[1] for l in line_imgs)) // 2
page[body_total + SIGN_GAP:, sx:sx + sign.shape[1]] = sign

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
