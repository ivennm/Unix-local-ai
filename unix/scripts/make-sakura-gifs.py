# Draws the Sakura theme's pixel-art GIFs into build/theme-gifs/sakura/{inchat,outchat}.
# Every frame is drawn in code, with a white bunny mascot in the same style as Tokyo Night's neko
# (it reuses that script's canvas, font and eyes). Every GIF is saved twice: "<name>-light.gif" is a
# pastel daytime scene for light mode, "<name>-dark.gif" the same scene at dusk for dark mode; the app
# shows the one for its current mode (src/themeGifs.js). File names are the keywords the app matches on.
#
#   python scripts/make-sakura-gifs.py        (needs Pillow: pip install pillow)
import importlib.util
import math
import os
import random
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('tn', os.path.join(HERE, 'make-tokyo-night-gifs.py'))
tn = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tn)
Canvas, W, H, SCALE, C = tn.Canvas, tn.W, tn.H, tn.SCALE, tn.C
ROOT = os.path.join(HERE, '..', 'build', 'theme-gifs', 'sakura')

# Scene colors per mode, from src/themes/sakura.css: blush, cream and sage by day; purple dusk with a pale moon.
SCENES = {
    'light': {
        'sky1': (255, 232, 236), 'sky2': (255, 246, 242), 'ground': (214, 234, 222), 'ground2': (190, 222, 206),
        'branch': (138, 101, 96), 'petal': (238, 143, 163), 'petal2': (247, 185, 198), 'leaf': (159, 205, 185),
        'cream': (255, 246, 244), 'line': (138, 101, 96), 'lan': (232, 110, 125), 'glow': (255, 214, 150),
        'moon': (255, 222, 150), 'sun': (255, 205, 140), 'cloud': (255, 255, 255), 'paper': (255, 252, 246),
        'wood': (196, 150, 120), 'note': (217, 103, 125), 'tea': (140, 190, 120), 'rain': (150, 170, 220),
        'dango1': (247, 168, 190), 'dango2': (255, 250, 240), 'dango3': (150, 205, 140), 'heart': (232, 90, 120),
        'spark': (255, 200, 90), 'ink': (90, 63, 59), 'sign': (217, 103, 125), 'edge': (236, 180, 194),
    },
    'dark': {
        'sky1': (36, 24, 59), 'sky2': (67, 46, 102), 'ground': (58, 40, 89), 'ground2': (74, 54, 110),
        'branch': (110, 91, 214), 'petal': (255, 140, 198), 'petal2': (255, 190, 226), 'leaf': (127, 224, 192),
        'cream': (255, 243, 230), 'line': (106, 63, 158), 'lan': (255, 120, 150), 'glow': (255, 214, 150),
        'moon': (255, 243, 196), 'sun': (255, 214, 150), 'cloud': (110, 90, 150), 'paper': (246, 234, 255),
        'wood': (120, 86, 150), 'note': (255, 233, 168), 'tea': (127, 224, 192), 'rain': (160, 170, 240),
        'dango1': (255, 160, 200), 'dango2': (255, 245, 235), 'dango3': (127, 224, 192), 'heart': (255, 110, 160),
        'spark': (255, 233, 168), 'ink': (246, 234, 255), 'sign': (255, 140, 198), 'edge': (200, 180, 232),
    },
}
MODE = {'mode': 'light'}

# The bunny: white with pink inner ears, the neko's eyes, blush and mouth, and a round puff tail.
BUNNY_PALS = {
    'light': {'O': (198, 150, 166), 'S': (240, 222, 228), 'W': (255, 255, 255), 'P': (255, 190, 214), 'E': (90, 62, 72),
              'H': (255, 255, 255), 'N': (190, 120, 140), 'h': (217, 103, 125), 'c': (255, 233, 168)},
    'dark': {'O': (206, 184, 232), 'S': (236, 226, 246), 'W': (255, 255, 255), 'P': (255, 180, 214), 'E': (80, 56, 96),
             'H': (255, 255, 255), 'N': (220, 120, 170), 'h': (255, 140, 198), 'c': (255, 233, 168)},
}
EARS = {
    'up': [
        '......OOO.....OOO......',
        '.....OWWWO...OWWWO.....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '....OOWPWOOOOOWPWOO....',
    ],
    'tilt': [  # the right ear bends at the tip (a little wave)
        '......OOO.......OOO....',
        '.....OWWWO....OWWWO....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '.....OWPWO...OWPWO.....',
        '....OOWPWOOOOOWPWOO....',
    ],
    'droop': ['.' * 23] * 6 + ['....' + 'O' * 15 + '....'],  # sad / sleepy: the ears hang down beside the face (LOP_EAR)
}


def bunny_rows(eyes='open', ears='up'):
    e = tn.EYES[eyes]
    left, right = e if isinstance(e, tuple) else (e, [row[::-1] for row in e])
    rows = EARS[ears] + [
        '..OO' + 'W' * 15 + 'OO..',
        '.O' + 'W' * 19 + 'O.',
        '.O' + 'W' * 19 + 'O.',
        '.O' + 'WWWW' + left[0] + 'WWWWW' + right[0] + 'WWWW' + 'O.',
        '.O' + 'WWWW' + left[1] + 'WWWWW' + right[1] + 'WWWW' + 'O.',
        '.O' + 'WWW' + 'P' + left[2] + 'WWNWW' + right[2] + 'P' + 'WWW' + 'O.',
        '.O' + 'WWW' + 'PP' + 'WWW' + 'NPN' + 'WWW' + 'PP' + 'WWW' + 'O.',
        '.S' + 'W' * 19 + 'O.',
        '..S' + 'W' * 17 + 'O..',
        '...S' + 'W' * 15 + 'O...',
        '....OO' + 'W' * 11 + 'OO....',
        '.....O' + 'S' * 11 + 'O.....',
        '.....O' + 'W' * 11 + 'O.....',
        '.....O' + 'WWOWWWWWOWW' + 'O.....',
        '.....' + 'O' * 13 + '.....',
    ]
    assert all(len(r) == 23 for r in rows), [len(r) for r in rows]
    return rows


PUFF = ['.OO.', 'OWWO', 'OWWO', '.OO.']
# A lop ear: starts at the top corner of the head and flops down beside the face (the right one is mirrored).
LOP_EAR = ['..OOOO', '.OWWWO', 'OWPPO.', 'OWPO..', 'OWPO..', 'OWPO..', 'OWPO..', 'OWPO..', 'OWPO..', 'OWWO..', '.OO...']
PAW = ['.OOO.', 'OWWWO', 'OWPWO', 'OWWWO', '.OOO.']


def bpal():
    return BUNNY_PALS[MODE['mode']]


def bunny(cv, x, y, eyes='open', ears='up', wiggle=0):
    # 23x22, standing on y + 21. The puff tail peeks out behind the right side.
    cv.sprite(x + 18, y + 16 + (wiggle % 2), PUFF, bpal())
    cv.sprite(x, y, bunny_rows(eyes, ears), bpal())
    if ears == 'droop':
        cv.sprite(x - 1, y + 5, LOP_EAR, bpal())
        cv.sprite(x + 18, y + 5, [row[::-1] for row in LOP_EAR], bpal())


# ---------- scene helpers ----------

def sky(cv):
    cv.vgrad(0, H, 'sky1', 'sky2')


def ground(cv, y=26):
    cv.rect(0, y, W, H - y, 'ground')
    cv.hline(0, W, y, 'ground2')


def line(cv, x0, y0, x1, y1, c, w=1):
    n = max(abs(x1 - x0), abs(y1 - y0), 1)
    for i in range(int(n) + 1):
        x = x0 + (x1 - x0) * i / n
        y = y0 + (y1 - y0) * i / n
        cv.rect(round(x - (w - 1) / 2), round(y - (w - 1) / 2), w, w, c)


def blossom(cv, x, y, big=False):
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        cv.put(x + dx, y + dy, 'petal2' if big else 'petal')
    if big:
        for dx, dy in ((2, 0), (-2, 0), (0, 2), (0, -2), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            cv.put(x + dx, y + dy, 'petal')
    cv.put(x, y, 'glow' if big else 'petal2')


def branch(cv, pts, flowers, w=2):
    for (a, b) in zip(pts, pts[1:]):
        line(cv, *a, *b, 'branch', w)
    for (x, y, big) in flowers:
        blossom(cv, x, y, big)


def petals(cv, f, n=8, seed=3, frames=16):
    rnd = random.Random(seed)
    for _ in range(n):
        x0, y0, sp = rnd.randrange(W + 10), rnd.randrange(H), rnd.choice([1, 1.5, 2])
        t = f * sp
        x = (x0 - t * 0.8 + math.sin((f + x0) / 2) * 1.5) % (W + 6) - 3
        y = (y0 + t) % (H + 4) - 2
        cv.put(x, y, 'petal')
        if (f + x0) % 3:
            cv.put(x + 1, y, 'petal2')


def sparkle(cv, x, y, on=True, c='spark'):
    if on:
        for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            cv.put(x + dx, y + dy, c)
    else:
        cv.put(x, y, c)


def heart(cv, x, y, s=1, c='heart'):
    HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...']
    for j, row in enumerate(HEART):
        for i, ch in enumerate(row):
            if ch == '#':
                cv.rect(x + i * s, y + j * s, s, s, c)


def moon_or_sun(cv, x, y, r=4, kind=None):
    # kind: 'moon' or 'sun'; by default the moon at dusk (dark mode) and the sun by day.
    kind = kind or ('moon' if MODE['mode'] == 'dark' else 'sun')
    if kind == 'moon' and MODE['mode'] == 'light':  # by day a crescent, so it doesn't read as the sun
        for j in range(y - r - 1, y + r + 2):
            for i in range(x - r - 1, x + r + 2):
                if (i - x) ** 2 + (j - y) ** 2 <= r * r and (i - x - 2) ** 2 + (j - y + 1) ** 2 > (r - 0.5) ** 2:
                    cv.put(i, j, 'moon')
        return
    if kind == 'moon':
        cv.halo([(x + dx, y + dy) for dx in range(-r, r + 1) for dy in range(-r, r + 1) if dx * dx + dy * dy <= r * r], 'moon', 0.25, 3)
        cv.circle(x, y, r, 'moon')
    else:
        cv.halo([(x + dx, y + dy) for dx in range(-r, r + 1) for dy in range(-r, r + 1) if dx * dx + dy * dy <= r * r], 'sun', 0.3, 3)
        cv.circle(x, y, r, 'sun')


def save(frames, name, folder, ms=120):
    name = f"{name}-{MODE['mode']}"
    os.makedirs(os.path.join(ROOT, folder), exist_ok=True)
    big = [f.im.resize((W * SCALE, H * SCALE), Image.NEAREST) for f in frames]
    sheet = Image.new('RGB', (W * SCALE, H * SCALE * len(big)))
    for i, b in enumerate(big):
        sheet.paste(b, (0, i * H * SCALE))
    pal = sheet.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = [b.quantize(palette=pal, dither=Image.Dither.NONE) for b in big]
    p = os.path.join(ROOT, folder, name + '.gif')
    out[0].save(p, save_all=True, append_images=out[1:], duration=ms, loop=0, optimize=True, disposal=1)
    print(f'{folder}/{name}.gif  {len(frames)} frames  {os.path.getsize(p) // 1024} KB')


def new():
    cv = Canvas('bgd')
    sky(cv)
    return cv


BRANCH_TOP = ([(41, 2), (30, 4), (20, 3), (12, 6), (4, 5)], [(30, 4, True), (20, 3, False), (12, 6, True), (6, 4, False), (25, 7, False), (36, 2, False)])

# ---------------- outchat: the sidebar ----------------


def morning_window():
    fs = []
    for f in range(16):
        cv = new()
        # a round window with a branch and the morning sun outside
        cv.rect(2, 2, 18, 18, 'wood')
        cv.rect(3, 3, 16, 16, 'sky1')
        moon_or_sun(cv, 14, 8, 3)
        line(cv, 3, 14, 18, 9, 'branch', 1)
        for (x, y) in ((7, 13), (12, 11), (16, 10)):
            blossom(cv, x, y)
        cv.rect(10, 3, 1, 16, 'wood')
        cv.rect(3, 10, 16, 1, 'wood')
        ground(cv)
        petals(cv, f, 6, 11)
        bunny(cv, 16, 4, 'blink' if f in (5, 6) else 'open', wiggle=f // 2)
        fs.append(cv)
    save(fs, 'morning-window-bunny', 'outchat', 130)


def afternoon_picnic():
    fs = []
    for f in range(16):
        cv = new()
        branch(cv, *BRANCH_TOP)
        ground(cv, 24)
        # a checked picnic blanket
        for i in range(0, 40, 2):
            for j in range(25, 30):
                cv.put(i + (j % 2), j, 'petal2')
        petals(cv, f, 7, 5)
        bunny(cv, 9, 4, 'happy' if f % 8 < 5 else 'blink', wiggle=f // 2)
        # a cup of green tea beside it
        cv.rect(32, 22, 5, 4, 'cream')
        cv.rect(33, 22, 3, 1, 'tea')
        for s in range(3):
            cv.put(34 + round(math.sin(f / 2 + s)), 20 - s * 2, 'cream')
        fs.append(cv)
    save(fs, 'afternoon-picnic-bunny', 'outchat', 130)


def evening_lanterns():
    fs = []
    for f in range(16):
        cv = new()
        if MODE['mode'] == 'light':  # by day the "evening" sky blushes orange near the ground
            cv.vgrad(12, H, 'sky1', 'sun')
        branch(cv, [(41, 3), (28, 6), (14, 4), (0, 7)], [(28, 6, True), (14, 4, True), (6, 6, False), (35, 4, False), (20, 5, False)])
        sway = round(math.sin(f / 16 * math.tau))
        for k, x in enumerate((10, 24, 35)):
            y = 7 if k != 1 else 8
            cv.put(x, y - 1, 'line')
            cv.put(x, y, 'line')
            dx = sway * (1 if k % 2 else -1)
            cv.halo([(i, j) for i in range(x - 2 + dx, x + 3 + dx) for j in range(y + 1, y + 7)], 'glow', 0.3, 2)
            cv.rect(x - 2 + dx, y + 1, 5, 6, 'lan')
            cv.hline(x - 2 + dx, x + 2 + dx, y + 3, 'glow')
            cv.rect(x - 1 + dx, y + 7, 3, 1, 'line')
        ground(cv)
        petals(cv, f, 5, 9)
        fs.append(cv)
    save(fs, 'evening-lanterns', 'outchat', 130)


def night_moon_blossoms():
    fs = []
    for f in range(16):
        cv = new()
        rnd = random.Random(4)
        for k in range(10):
            x, y = rnd.randrange(W), rnd.randrange(14)
            if (f + k) % 5:
                cv.put(x, y, 'cream')
        moon_or_sun(cv, 32, 11, 5, kind='moon')
        branch(cv, [(14, 1), (24, 3), (41, 2)], [(18, 2, True), (26, 3, False), (33, 2, True), (39, 3, False)])
        ground(cv)
        petals(cv, f, 6, 21)
        bunny(cv, 3, 4, 'blink' if f % 8 < 6 else 'open', wiggle=f // 4)
        if f % 8 < 5:  # sleepy Zs
            z = f % 8
            cv.text(25 + z % 2, 20 - z * 2, 'Z', 'ink')
        fs.append(cv)
    save(fs, 'night-moon-blossoms-bunny', 'outchat', 150)


def listening_music():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bob = 1 if f % 4 < 2 else 0
        x, y = 9, 4 + bob
        bunny(cv, x, y, 'happy', ears='tilt' if f % 4 < 2 else 'up', wiggle=f)
        # headphones: a band over the head, between the ears, and a cup on each side
        line(cv, x, y + 11, x + 4, y + 6, 'note', 1)
        cv.hline(x + 4, x + 18, y + 6, 'note')
        line(cv, x + 18, y + 6, x + 22, y + 11, 'note', 1)
        cv.rect(x - 1, y + 10, 3, 5, 'note')
        cv.rect(x + 21, y + 10, 3, 5, 'note')
        # notes floating up
        for k, (x0, c) in enumerate([(4, 'petal'), (35, 'leaf'), (2, 'note')]):
            y = 20 - ((f + k * 4) % 12) * 1.5
            x = x0 + round(math.sin((f + k * 3) / 2))
            if y > 0:
                cv.rect(x, y, 1, 3, c)
                cv.put(x - 1, y + 2, c)
                cv.put(x + 1, y, c)
        fs.append(cv)
    save(fs, 'listening-music-bunny', 'outchat', 120)


def writing_brush():
    fs = []
    for f in range(24):
        cv = new()
        ground(cv, 25)
        # a sheet of paper on a low desk, brush strokes appearing
        cv.rect(2, 23, 20, 2, 'wood')
        cv.rect(4, 13, 16, 10, 'paper')
        n = min(f, 18)
        for k in range(n):
            col, row = k % 6, k // 6
            cv.put(16 - row * 4, 15 + col, 'ink')
        bunny(cv, 17, 4, 'blink' if f % 10 in (6, 7) else 'open', wiggle=f // 3)
        # the brush in its paw
        line(cv, 19, 19, 15 - (f % 4 < 2), 15 + (f % 4 < 2), 'wood', 1)
        cv.put(15 - (f % 4 < 2), 15 + (f % 4 < 2), 'ink')
        fs.append(cv)
    save(fs, 'writing-typing-brush-bunny', 'outchat', 140)


def thinking_bunny():
    fs = []
    for f in range(16):
        cv = new()
        ground(cv)
        bunny(cv, 1, 4, 'blink' if f in (9, 10) else 'open', wiggle=f // 4)
        cv.put(24, 13, 'edge')
        cv.rect(25, 10, 2, 2, 'edge')
        cv.rect(25, 1, 15, 8, 'edge')
        cv.rect(26, 0, 13, 10, 'edge')
        cv.rect(26, 1, 13, 8, 'cream')
        cv.rect(27, 1, 11, 8, 'cream')
        if f % 16 >= 4:  # a blossom blooms in the thought
            blossom(cv, 32, 5, big=f % 16 >= 8)
        fs.append(cv)
    save(fs, 'thinking-bunny', 'outchat', 150)


# ---------------- inchat: reactions and greetings ----------------


def hi_bunny():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        petals(cv, f, 5, 2)
        bunny(cv, 4, 4, 'happy', ears='tilt' if f % 4 < 2 else 'up', wiggle=f)
        cv.sprite(24 + (1 if f % 4 < 2 else 0), 12 - (f % 2), PAW, bpal())
        blossom(cv, 33, 7, big=True)
        fs.append(cv)
    save(fs, 'hi-bunny-wave', 'inchat', 140)


def heart_bunny():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bunny(cv, 2, 4, 'happy', wiggle=f // 2)
        s = 2 if f % 6 in (0, 1) else 1
        hx, hy = (31 - 3 * s, 10 - 3 * s)
        pts = [(hx + i * s + a, hy + j * s + b) for j, row in enumerate(['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'])
               for i, ch in enumerate(row) if ch == '#' for a in range(s) for b in range(s)]
        cv.halo(pts, 'heart', 0.3, 2)
        heart(cv, hx, hy, s)
        for k in range(3):
            y = 18 - (f + k * 4) % 12
            cv.put(26 + k * 5, y, 'petal')  # little petals rising
        fs.append(cv)
    save(fs, 'heart-love-bunny', 'inchat', 130)


def sad_bunny():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bunny(cv, 9, 7, 'open', ears='droop')
        # a small cloud dropping rain and petals
        for (cx, cy, r) in [(16, 2, 2), (20, 1, 3), (24, 2, 2)]:
            cv.circle(cx, cy, r, 'cloud')
        cv.rect(14, 2, 12, 2, 'cloud')
        rnd = random.Random(2)
        for k in range(5):
            x = 16 + k * 2
            y = 5 + (f + rnd.randrange(4)) % 4
            cv.put(x, y, 'rain')
        if f % 6 < 4:
            cv.put(15, 21 + (f % 6) // 2, 'rain')
            cv.put(25, 21 + ((f + 2) % 6) // 2, 'rain')
        fs.append(cv)
    save(fs, 'sad-rain-bunny', 'inchat', 140)


def eating_dango():
    fs = []
    for f in range(16):
        cv = new()
        ground(cv)
        bunny(cv, 2, 4, 'happy' if f % 8 >= 4 else 'open', wiggle=f // 2)
        # hanami dango: pink, white and green on a stick; one ball is eaten every few frames
        left = 3 - (f // 5) % 4
        cv.rect(31, 6, 1, 18, 'wood')
        for k, c in enumerate(('dango1', 'dango2', 'dango3')):
            if k >= 3 - left:
                cv.circle(31, 9 + k * 5, 2, c)
        if left < 3 and f % 5 < 2:
            for (dx, dy) in ((-2, -2), (2, -3), (0, -4)):
                cv.put(23 + dx, 16 + dy, 'cream')  # crumbs
        fs.append(cv)
    save(fs, 'eating-food-dango-bunny', 'inchat', 130)


def clap_petals():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        hop = [0, 1, 2, 3, 2, 1, 0, 0, 0, 0, 0, 0][f]
        bunny(cv, 9, 4 - hop, 'happy', ears='tilt' if hop else 'up', wiggle=f)
        # a burst of petals around it
        t = f % 12
        for a in range(10):
            ang = a * math.tau / 10
            r = 4 + t * 1.6
            x, y = 20 + r * math.cos(ang), 12 + r * 0.7 * math.sin(ang)
            if t < 9 and not (8 < x < 32 and 2 < y < 26):
                cv.put(x, y, 'petal' if a % 2 else 'petal2')
        fs.append(cv)
    save(fs, 'clap-yay-petals-bunny', 'inchat', 100)


def cute_blush():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bunny(cv, 9, 4 - (1 if f % 6 in (1, 2) else 0), 'happy' if f % 6 < 4 else 'blink', wiggle=f // 2)
        for k, (x, y) in enumerate([(4, 8), (35, 6), (6, 18), (36, 16), (33, 22)]):
            if (f + k) % 4 < 2:
                heart(cv, x - 3, y - 2, 1, 'petal') if k % 2 else sparkle(cv, x, y)
            else:
                cv.put(x, y, 'petal2')
        fs.append(cv)
    save(fs, 'cute-blush-bunny', 'inchat', 130)


def wow_bunny():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bunny(cv, 9, 4, 'wow', ears='up', wiggle=f)
        for k, (x, y) in enumerate([(5, 6), (35, 5), (4, 16), (36, 15), (20, 1)]):
            sparkle(cv, x, y, (f + k) % 3 == 0)
        fs.append(cv)
    save(fs, 'wow-amazing-bunny', 'inchat', 120)


def what_bunny():
    fs = []
    Q = ['.####.', '##..##', '....##', '...##.', '..##..', '..##..', '......', '..##..']
    for f in range(12):
        cv = new()
        ground(cv)
        for j, row in enumerate(Q):
            for i, ch in enumerate(row):
                if ch == '#':
                    cv.rect(3 + i * 2, 5 + j * 2, 2, 2, 'sign')
        bunny(cv, 16, 4, 'blink' if f in (6, 7) else 'open', ears='tilt' if f % 6 < 3 else 'up', wiggle=f // 3)
        fs.append(cv)
    save(fs, 'what-huh-bunny', 'inchat', 130)


def ok_bunny():
    fs = []
    pts = [(25, 13), (26, 14), (27, 15), (28, 16), (29, 15), (30, 14), (31, 13), (32, 12), (33, 11), (34, 10), (35, 9), (36, 8)]
    for f in range(10):
        cv = new()
        ground(cv)
        bunny(cv, 1, 4, 'happy', wiggle=f)
        n = min(len(pts), (f + 1) * 2)
        for (x, y) in pts[:n]:
            cv.rect(x, y, 2, 2, 'leaf')
        if n == len(pts):
            cv.halo([(x + a, y + b) for (x, y) in pts for a in range(2) for b in range(2)], 'leaf', 0.3, 2)
        fs.append(cv)
    save(fs, 'ok-yes-bunny', 'inchat', 120)


def angry_bunny():
    fs = []
    for f in range(10):
        cv = new()
        ground(cv)
        shake = [0, 1, 0, -1][f % 4]
        bunny(cv, 9 + shake, 4, 'angry', wiggle=f)
        for k, x in enumerate((5, 34)):
            y = 12 - (f + k * 3) % 7
            cv.rect(x, y, 2, 2, 'cloud')
        if f % 4 < 2:
            for (dx, dy) in [(0, 0), (2, 0), (0, 2), (2, 2), (1, 1)]:
                cv.rect(33 + dx * 1.5, 1 + dy * 1.5, 2, 2, 'heart')
        fs.append(cv)
    save(fs, 'angry-bunny', 'inchat', 110)


def dance_bunny():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        hop = [0, 2, 3, 2, 0, 0][f % 6]
        bunny(cv, 9 + (1 if f % 12 < 6 else -1), 4 - hop, 'happy', ears='tilt' if f % 6 < 3 else 'up', wiggle=f)
        for k, (x0, c) in enumerate([(4, 'petal'), (35, 'leaf'), (6, 'note'), (33, 'petal')]):
            y = 22 - ((f + k * 3) % 12) * 1.8
            if y > 0:
                cv.rect(x0, y, 1, 3, c)
                cv.put(x0 - 1, y + 2, c)
                cv.put(x0 + 1, y, c)
        fs.append(cv)
    save(fs, 'dance-music-bunny', 'inchat', 110)


def morning_tea():
    fs = []
    for f in range(12):
        cv = new()
        moon_or_sun(cv, 33, 6, 4)
        branch(cv, [(0, 2), (12, 5), (22, 3)], [(12, 5, True), (20, 3, False), (5, 3, False)])
        ground(cv, 24)
        bunny(cv, 1, 3, 'blink' if f in (4, 5) else 'open', wiggle=f // 3)
        # a tea cup with steam
        cv.rect(28, 19, 8, 6, 'cream')
        cv.rect(29, 20, 6, 1, 'tea')
        cv.rect(36, 20, 2, 1, 'cream')
        cv.rect(37, 21, 1, 2, 'cream')
        cv.rect(36, 23, 2, 1, 'cream')
        for k, x0 in enumerate((30, 33)):
            for s in range(3):
                y = 17 - s * 2 - (f % 3) * 0.6
                cv.put(x0 + round(math.sin(s + f / 2 + k * 2)), y, 'cream')
        fs.append(cv)
    save(fs, 'morning-tea-bunny', 'inchat', 140)


def night_sleepy():
    fs = []
    for f in range(14):
        cv = new()
        rnd = random.Random(12)
        for k in range(12):
            x, y = rnd.randrange(W), rnd.randrange(16)
            if (f + k) % 5:
                cv.put(x, y, 'cream')
        moon_or_sun(cv, 32, 8, 5, kind='moon')
        ground(cv, 24)
        bunny(cv, 1, 2, 'blink', ears='droop', wiggle=0)
        if f % 7 < 4:
            z = f % 7
            cv.text(24 + z % 3, 16 - z * 2, 'Z', 'ink')
        fs.append(cv)
    save(fs, 'night-sleepy-bunny', 'inchat', 160)


ALL = [morning_window, afternoon_picnic, evening_lanterns, night_moon_blossoms, listening_music, writing_brush, thinking_bunny,
       hi_bunny, heart_bunny, sad_bunny, eating_dango, clap_petals, cute_blush, wow_bunny, what_bunny, ok_bunny, angry_bunny,
       dance_bunny, morning_tea, night_sleepy]

if __name__ == '__main__':
    only = sys.argv[1:]
    for fn in ALL:
        if not only or any(o in fn.__name__ for o in only):
            for mode in ('light', 'dark'):
                MODE['mode'] = mode
                C.update(SCENES[mode])
                fn()
