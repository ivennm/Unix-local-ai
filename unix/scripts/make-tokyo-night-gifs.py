# Draws the Tokyo Night theme's pixel-art GIFs into build/theme-gifs/tokyo-night/{inchat,outchat}.
# Every frame is drawn in code (no source images), in the Tokyo Night palette, with a small neko mascot.
# File names are the keywords the app matches on (src/themeGifs.js): "sad-rain.gif" reacts to sad and rain.
#
#   python scripts/make-tokyo-night-gifs.py        (needs Pillow: pip install pillow)
# The same folders also hold a few free-licence GIFs (listed in CREDITS.md there); this script leaves them alone.
import math
import os
import random
import sys

from PIL import Image

W, H, SCALE = 40, 30, 4  # drawn at 40x30, saved at 160x120 (the size the app shows them at)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'theme-gifs', 'tokyo-night')

C = {
    'bg': (26, 27, 38), 'bgd': (22, 22, 30), 'hl': (41, 46, 66), 'ed': (65, 72, 104), 'cm': (86, 95, 137),
    'fg': (192, 202, 245), 'fgd': (169, 177, 214), 'blue': (122, 162, 247), 'cyan': (125, 207, 255),
    'cyan2': (42, 195, 222), 'mag': (187, 154, 247), 'pur': (157, 124, 216), 'org': (255, 158, 100),
    'yel': (224, 175, 104), 'grn': (158, 206, 106), 'teal': (26, 188, 156), 'red': (247, 118, 142),
    'far': (35, 38, 55), 'near': (28, 30, 44), 'win': (224, 175, 104), 'pink': (255, 160, 190),
    'sky1': (36, 40, 59), 'sky2': (52, 48, 82), 'dawn': (255, 190, 140), 'dawn2': (200, 140, 170),
    'white': (235, 238, 255), 'k': (20, 20, 28),
}


class Canvas:
    def __init__(self, fill='bg'):
        self.im = Image.new('RGB', (W, H), C[fill])
        self.px = self.im.load()

    def put(self, x, y, c):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < W and 0 <= y < H and c:
            self.px[x, y] = C[c] if isinstance(c, str) else c

    def rect(self, x, y, w, h, c):
        for j in range(int(y), int(y + h)):
            for i in range(int(x), int(x + w)):
                self.put(i, j, c)

    def hline(self, x1, x2, y, c):
        for i in range(int(x1), int(x2) + 1):
            self.put(i, y, c)

    def vgrad(self, y1, y2, c1, c2):
        a, b = C[c1], C[c2]
        for y in range(y1, y2):
            t = (y - y1) / max(1, y2 - y1 - 1)
            col = tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3))
            for x in range(W):
                self.px[x, y] = col

    def circle(self, cx, cy, r, c):
        for j in range(int(cy - r - 1), int(cy + r + 2)):
            for i in range(int(cx - r - 1), int(cx + r + 2)):
                if (i - cx) ** 2 + (j - cy) ** 2 <= r * r:
                    self.put(i, j, c)

    def sprite(self, x, y, rows, pal, flip=False, s=1):
        for j, row in enumerate(rows):
            if flip:
                row = row[::-1]
            for i, ch in enumerate(row):
                if ch != '.':
                    self.rect(x + i * s, y + j * s, s, s, pal[ch])

    def halo(self, pts, c, a=0.3, r=2.2):
        # A soft glow that follows a shape: blend a color into pixels near (not on) its lit pixels.
        col = C[c]
        lit = set((int(x), int(y)) for x, y in pts)
        near = {}
        ri = int(r) + 1
        for (x, y) in lit:
            for j in range(y - ri, y + ri + 1):
                for i in range(x - ri, x + ri + 1):
                    if (i, j) in lit or not (0 <= i < W and 0 <= j < H):
                        continue
                    d = math.hypot(i - x, j - y)
                    if d <= r:
                        near[(i, j)] = min(near.get((i, j), 9), d)
        for (i, j), d in near.items():
            k = a * (1 - d / (r + 0.5))
            p = self.px[i, j]
            self.px[i, j] = tuple(int(p[m] + (col[m] - p[m]) * k) for m in range(3))

    def glow(self, x, y, w, h, c, a=0.25):
        # A soft halo: blend a color into the pixels around a lit shape.
        col = C[c]
        for j in range(int(y) - 1, int(y + h) + 1):
            for i in range(int(x) - 1, int(x + w) + 1):
                if 0 <= i < W and 0 <= j < H:
                    p = self.px[i, j]
                    self.px[i, j] = tuple(int(p[k] + (col[k] - p[k]) * a) for k in range(3))

    def text(self, x, y, s, c):
        for ch in s:
            g = FONT[ch]
            for j, row in enumerate(g):
                for i, b in enumerate(row):
                    if b == '#':
                        self.put(x + i, y + j, c)
            x += len(g[0]) + 1


FONT = {
    'H': ['#.#', '#.#', '###', '#.#', '#.#'], 'I': ['###', '.#.', '.#.', '.#.', '###'], 'O': ['###', '#.#', '#.#', '#.#', '###'],
    'K': ['#.#', '##.', '#..', '##.', '#.#'], 'W': ['#...#', '#...#', '#.#.#', '##.##', '#...#'], '?': ['###', '..#', '.##', '...', '.#.'],
    '!': ['#', '#', '#', '.', '#'], 'Z': ['###', '..#', '.#.', '#..', '###'], ' ': ['.', '.', '.', '.', '.'],
}

# The neko is a round kawaii cat head (after the user's reference picture): stepped ears with pink inside,
# a soft outline, compact dark eyes with the top-outer pixel cut, blush hugging the eyes' outer corners,
# a tiny pink-centred mouth and two whiskers each side. 23x18 pixels.
# Two coats: white for light mode, black for dark mode (gold eyes so they show). GIFs with the neko are
# saved twice, "<name>-light.gif" and "<name>-dark.gif"; the app shows the one for its current mode
# (src/themeGifs.js).
NEKO_PALS = {
    'light': {'O': (216, 206, 210), 'S': (233, 220, 227), 'W': (255, 255, 255), 'P': (255, 194, 235), 'E': (80, 68, 74),
              'H': (255, 255, 255), 'M': (152, 132, 146), 'N': (152, 132, 146), 'T': 'cyan', 'R': 'red'},
    'dark': {'O': (150, 138, 196), 'S': (118, 108, 160), 'W': (34, 32, 46), 'P': (240, 150, 200), 'E': (244, 200, 110),
             'H': (255, 255, 255), 'M': (150, 138, 196), 'N': (236, 140, 176), 'T': 'cyan', 'R': 'red'},
}
STATE = {'mode': 'dark', 'neko': False}  # which coat is being drawn; whether the current GIF has the neko


def pal():
    STATE['neko'] = True
    return NEKO_PALS[STATE['mode']]


# Eyes: the left eye is 3x3 at columns 6-8, rows 9-11 (the right one is its mirror image at 14-16).
EYES = {
    'open': ['WEE', 'EEE', 'EEE'],    # the reference look
    'blink': ['WWW', 'WWW', 'EEE'],
    'happy': ['WWW', 'WEW', 'EWE'],   # ^ ^
    # round, with the shine in the top-left corner of both eyes (given per eye, so it isn't mirrored)
    'wow': (['HEE', 'EEE', 'EEE'], ['HEE', 'EEE', 'EEE']),
    'angry': ['EEW', 'EEE', 'WEE'],   # cut on the inner side instead
}


def _face(eyes='open'):
    e = EYES[eyes]
    left, right = e if isinstance(e, tuple) else (e, [row[::-1] for row in e])
    L = lambda i: left[i]
    R = lambda i: right[i]
    rows = [
        '....OOO.........OOO....',
        '...OWWWO.......OWWWO...',
        '...OWPWWO.....OWWPWO...',
        '..OWPPPWWOOOOOWWPPPWO..',
        '..OWPPWWWWWWWWWWWPPWO..',
        '..OWPWWWWWWWWWWWWWPWO..',
        '..O' + 'W' * 17 + 'O..',
        '.O' + 'W' * 19 + 'O.',
        '.O' + 'W' * 19 + 'O.',
        '.O' + 'WWWW' + L(0) + 'WWWWW' + R(0) + 'WWWW' + 'O.',
        'MMM' + 'WWW' + L(1) + 'WWWWW' + R(1) + 'WWW' + 'MMM',
        '.S' + 'WWW' + 'P' + L(2) + 'WWNWW' + R(2) + 'P' + 'WWW' + 'O.',
        'MMM' + 'WW' + 'PP' + 'WWW' + 'NPN' + 'WWW' + 'PP' + 'WW' + 'MMM',
        '.S' + 'W' * 19 + 'O.',
        '..S' + 'W' * 17 + 'O..',
        '...S' + 'W' * 15 + 'O...',
        '....OO' + 'W' * 11 + 'OO....',
        # a small sitting body: a soft chin line, then two front paws
        '.....O' + 'S' * 11 + 'O.....',
        '.....O' + 'W' * 11 + 'O.....',
        '.....O' + 'W' * 11 + 'O.....',
        '.....O' + 'WWOWWWWWOWW' + 'O.....',
        '.....' + 'O' * 13 + '.....',
    ]
    assert all(len(r) == 23 for r in rows), [len(r) for r in rows]
    return rows


NEKO = _face('open')
NEKO_BLINK = _face('blink')
NEKO_HAPPY = _face('happy')
NEKO_SAD = _face('open')  # the sad GIF adds tears and a rain cloud; the face stays cute
NEKO_ANGRY = _face('angry')
NEKO_WOW = _face('wow')


# A curled tail behind the body's right side, in three swish frames.
TAIL = [
    ['...OO', '..OWO', '.OWO.', 'OWO..', 'OO...'],
    ['.....', '..OOO', '.OWWO', 'OWOO.', 'OO...'],
    ['..OO.', '.OWWO', '..OWO', '.OWO.', 'OO...'],
]


def neko(cv, x, y, face=NEKO, tail=0, s=1):
    # 23x22: the head (rows 0-16) on a small body (rows 17-21), the tail drawn first so the body covers its base.
    cv.sprite(x + 16 * s, y + 16 * s, TAIL[tail % len(TAIL)], pal(), s=s)
    cv.sprite(x, y, face, pal(), s=s)


def city(cv, rnd_seed, base=26, lit=None, frame=0):
    rnd = random.Random(rnd_seed)
    x = 0
    while x < W:
        w = rnd.randint(4, 7)
        top = rnd.randint(base - 16, base - 6)
        cv.rect(x, top, w, H - top, 'far')
        x += w
    rnd = random.Random(rnd_seed + 1)
    x = -1
    while x < W:
        w = rnd.randint(5, 8)
        top = rnd.randint(base - 11, base - 3)
        cv.rect(x, top, w, H - top, 'near')
        for j in range(top + 2, H - 2, 3):
            for i in range(x + 1, x + w - 1, 2):
                v = rnd.random()
                on = v > 0.45 and not (v > 0.85 and (frame + int(v * 100)) % 7 < 2)
                if on:
                    cv.put(i, j, 'win' if v < 0.92 else 'cyan')
        x += w + 1


def stars(cv, seed, n, frame, ymax=12):
    rnd = random.Random(seed)
    for k in range(n):
        x, y = rnd.randrange(W), rnd.randrange(ymax)
        if (frame + k) % 5:
            cv.put(x, y, 'fgd' if k % 3 else 'white')


def rain(cv, frame, n=18, seed=5, col='cm'):
    rnd = random.Random(seed)
    for _ in range(n):
        x0, y0, sp = rnd.randrange(W + 10), rnd.randrange(H), rnd.choice([2, 3])
        y = (y0 + frame * sp) % (H + 4) - 2
        x = (x0 - frame * sp // 3) % (W + 6) - 3
        cv.put(x, y, col)
        cv.put(x - 0.4, y + 1, col)


def moon(cv, x, y, r=4):
    # A crescent: inside one circle and outside a second one shifted up-right.
    for j in range(int(y - r - 1), int(y + r + 2)):
        for i in range(int(x - r - 1), int(x + r + 2)):
            if (i - x) ** 2 + (j - y) ** 2 <= r * r and (i - x - 2) ** 2 + (j - y + 1) ** 2 > (r - 0.5) ** 2:
                cv.put(i, j, 'fg')


def save(frames, name, folder, ms=110):
    os.makedirs(os.path.join(ROOT, folder), exist_ok=True)
    big = [f.im.resize((W * SCALE, H * SCALE), Image.NEAREST) for f in frames]
    # One shared palette, so colors don't shimmer between frames.
    sheet = Image.new('RGB', (W * SCALE, H * SCALE * len(big)))
    for i, b in enumerate(big):
        sheet.paste(b, (0, i * H * SCALE))
    pal = sheet.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = [b.quantize(palette=pal, dither=Image.Dither.NONE) for b in big]
    if STATE['neko']:
        name += '-' + STATE['mode']
    p = os.path.join(ROOT, folder, name + '.gif')
    out[0].save(p, save_all=True, append_images=out[1:], duration=ms, loop=0, optimize=True, disposal=1)
    print(f'{folder}/{name}.gif  {len(frames)} frames  {os.path.getsize(p) // 1024} KB')


# ---------------- outchat: the sidebar (time of day, or what the app is doing) ----------------

def night_city_rain():
    fs = []
    for f in range(16):
        cv = Canvas('bg')
        cv.vgrad(0, 20, 'bgd', 'sky1')
        stars(cv, 1, 10, f)
        moon(cv, 32, 5, 3)
        city(cv, 11, frame=f // 2)
        rain(cv, f)
        fs.append(cv)
    save(fs, 'night-city-rain', 'outchat', 100)


def morning_sunrise_train():
    fs = []
    for f in range(24):
        cv = Canvas()
        cv.vgrad(0, 22, 'sky2', 'dawn')
        sy = 19 - f * 0.12
        cv.circle(12, sy, 4, 'yel')
        cv.halo([(12 + dx, sy + dy) for dx in range(-4, 5) for dy in range(-4, 5) if dx * dx + dy * dy <= 16], 'yel', 0.35, 3)
        city(cv, 21, base=28, frame=0)
        # elevated rail and a train crossing
        cv.hline(0, W, 23, 'ed')
        for px in range(2, W, 9):
            cv.rect(px, 24, 1, 6, 'ed')
        tx = -16 + f * 2.4
        for car in range(3):
            cx = tx + car * 6
            cv.rect(cx, 19, 5, 4, 'fgd')
            cv.put(cx + 1, 20, 'win')
            cv.put(cx + 3, 20, 'win')
            cv.hline(cx, cx + 4, 22, 'mag')
        fs.append(cv)
    save(fs, 'morning-sunrise-train', 'outchat', 110)


def afternoon_vending_neko():
    fs = []
    for f in range(20):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        cv.rect(0, 26, W, 4, 'hl')
        # vending machine
        cv.rect(4, 5, 14, 21, 'blue')
        cv.rect(5, 6, 12, 10, 'white')
        cv.glow(4, 5, 14, 21, 'cyan', 0.35)
        for r in range(3):
            for c in range(4):
                cv.rect(6 + c * 3, 7 + r * 3, 2, 2, ['red', 'grn', 'org', 'mag'][(r + c) % 4])
        cv.rect(6, 18, 6, 1, 'k')
        cv.rect(14, 18, 2, 3, 'k')
        cv.rect(7, 22, 8, 3, 'k')
        # a can drops into the tray every loop
        if 6 <= f < 10:
            cv.rect(10, 13 + (f - 6) * 3, 2, 2, 'red')
        if f >= 10:
            cv.rect(10, 23, 2, 2, 'red')
        neko(cv, 17, 4, NEKO_HAPPY if f >= 11 else (NEKO_BLINK if f in (2, 3) else NEKO), tail=f // 3)
        fs.append(cv)
    save(fs, 'afternoon-vending-machine-neko', 'outchat', 120)


def evening_lanterns():
    fs = []
    for f in range(16):
        cv = Canvas()
        cv.vgrad(0, 30, 'sky2', 'pur')
        city(cv, 31, base=30, frame=f)
        sway = math.sin(f / 16 * math.tau)
        # a string with lanterns
        for x in range(W):
            y = 4 + int(3 * math.sin(x / W * math.pi))
            cv.put(x, y, 'cm')
        for k, x in enumerate([6, 15, 24, 33]):
            y = 4 + int(3 * math.sin(x / W * math.pi))
            dx = round(sway * (1 if k % 2 else -1))
            cv.put(x, y + 1, 'cm')
            cv.rect(x - 2 + dx, y + 2, 5, 6, 'org' if k % 2 == 0 else 'red')
            cv.hline(x - 2 + dx, x + 2 + dx, y + 4, 'yel')
            cv.rect(x - 1 + dx, y + 8, 3, 1, 'k')
            cv.halo([(i, j) for i in range(x - 2 + dx, x + 3 + dx) for j in range(y + 2, y + 8)], 'org', 0.22, 2)
        fs.append(cv)
    save(fs, 'evening-lanterns', 'outchat', 120)


def typing_terminal():
    code = [('blue', 5), ('mag', 9), ('grn', 7), ('cyan', 11), ('yel', 4), ('fgd', 8), ('mag', 6), ('grn', 10)]
    fs = []
    for f in range(32):
        cv = Canvas('bgd')
        cv.rect(3, 2, 34, 22, 'ed')
        cv.rect(4, 3, 32, 20, 'k')
        cv.put(5, 4, 'red'); cv.put(7, 4, 'yel'); cv.put(9, 4, 'grn')
        typed = f * 1.6
        y = 7
        left = typed
        for col, n in code:
            if left <= 0 or y > 21:
                break
            m = int(min(n, left))
            cv.hline(6, 6 + m - 1, y, col) if m > 0 else None
            if left < n and f % 4 < 2:
                cv.rect(6 + m, y - 1, 1, 2, 'fg')
            left -= n
            y += 2
        cv.rect(17, 24, 6, 2, 'ed')
        cv.rect(11, 26, 18, 2, 'hl')
        neko(cv, 17, 8, NEKO_BLINK if f % 12 in (5, 6) else NEKO, tail=f // 4)
        fs.append(cv)
    save(fs, 'typing-terminal-neko', 'outchat', 120)


def listening_music_cassette():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        cv.rect(6, 8, 28, 17, 'mag')
        cv.rect(8, 10, 24, 8, 'k')
        cv.rect(10, 20, 20, 4, 'pur')
        for cx in (13, 26):
            cv.circle(cx, 14, 3, 'fgd')
            a = f / 12 * math.tau + (0 if cx == 13 else 1)
            for k in range(3):
                ang = a + k * math.tau / 3
                cv.put(cx + 2 * math.cos(ang), 14 + 2 * math.sin(ang), 'k')
            cv.put(cx, 14, 'k')
        # notes drifting up
        for k, (x0, col) in enumerate([(4, 'cyan'), (33, 'yel'), (20, 'grn')]):
            y = 7 - ((f * 1 + k * 4) % 12) + 2
            x = x0 + round(math.sin((f + k * 3) / 2))
            if 0 <= y:
                cv.rect(x, y, 1, 3, col)
                cv.put(x - 1, y + 2, col)
                cv.put(x + 1, y, col)
        fs.append(cv)
    save(fs, 'listening-music-cassette', 'outchat', 110)


def thinking_neko():
    fs = []
    for f in range(16):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        stars(cv, 9, 8, f, 10)
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 0, 4, NEKO_BLINK if f in (9, 10) else NEKO, tail=f // 5)
        # thought bubble with dots appearing
        cv.put(23, 12, 'fgd')
        cv.rect(24, 10, 2, 2, 'fgd')
        cv.rect(23, 3, 14, 7, 'fg')
        cv.rect(24, 2, 12, 9, 'fg')
        for k in range(3):
            if f % 8 >= k * 2 + 1:
                cv.rect(26 + k * 4, 6, 2, 2, ['blue', 'mag', 'cyan'][k])
        fs.append(cv)
    save(fs, 'thinking-neko', 'outchat', 140)


def ramen_steam():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        cv.rect(0, 25, W, 5, 'ed')
        # bowl
        for j in range(8):
            w = 22 - j * 1.4
            cv.rect(20 - w / 2, 16 + j, w, 1, 'red' if j > 1 else 'fg')
        cv.hline(10, 30, 16, 'yel')
        cv.rect(13, 15, 3, 2, 'white')  # egg
        cv.put(14, 15, 'yel')
        cv.rect(22, 14, 4, 2, 'grn')  # scallion
        cv.rect(26, 4, 1, 13, 'yel')  # chopsticks
        cv.rect(28, 3, 1, 13, 'yel')
        for k, x0 in enumerate((14, 19, 24)):
            for s in range(5):
                y = 13 - s * 2 - (f % 4) * 0.5
                x = x0 + round(math.sin((s + f / 2 + k) * 1.2))
                if y > 0:
                    cv.put(x, y, 'cm' if s > 2 else 'fgd')
        fs.append(cv)
    save(fs, 'ramen-steam', 'outchat', 140)


def rooftop_neko_night():
    fs = []
    for f in range(16):
        cv = Canvas('bg')
        cv.vgrad(0, 22, 'bgd', 'sky1')
        stars(cv, 4, 14, f, 14)
        moon(cv, 30, 7, 5)
        city(cv, 41, base=30, frame=f // 2)
        # rooftop edge
        cv.rect(0, 24, W, 6, 'hl')
        cv.hline(0, W, 24, 'ed')
        neko(cv, 2, 2, NEKO_BLINK if f in (6, 7) else NEKO, tail=f // 4)
        fs.append(cv)
    save(fs, 'rooftop-neko-night', 'outchat', 140)


# ---------------- inchat: reactions under replies, and the new-chat greeting ----------------

def neon_sign(cv, x, y, s, col, on=True):
    w = sum(len(FONT[ch][0]) + 1 for ch in s) - 1
    cv.rect(x - 2, y - 2, w + 4, 9, 'bgd')
    if on:
        cv.glow(x - 2, y - 2, w + 4, 9, col, 0.25)
    for i in range(x - 2, x + w + 2):
        cv.put(i, y - 2, col if on else 'ed')
        cv.put(i, y + 6, col if on else 'ed')
    for j in range(y - 2, y + 7):
        cv.put(x - 2, j, col if on else 'ed')
        cv.put(x + w + 1, j, col if on else 'ed')
    cv.text(x, y, s, col if on else 'cm')


def hi_neko():
    fs = []
    paw = ['.OOO.', 'OWWWO', 'OWPWO', 'OWWWO', '.OOO.']
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        neon_sign(cv, 28, 4, 'HI', 'mag', on=f not in (7,))
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 1, 4, NEKO_HAPPY, tail=f // 3)
        cv.sprite(21 + (1 if f % 4 < 2 else 0), 12 - (f % 2), paw, pal())  # waving, beside the face
        fs.append(cv)
    save(fs, 'hi-neko-wave', 'inchat', 140)


def sad_rain():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 9, 7, NEKO_SAD, tail=0)
        # a little rain cloud just above the head, in front of it, with drops falling onto it
        for (cx, cy, r) in [(16, 2, 2), (20, 1, 3), (24, 2, 2)]:
            cv.circle(cx, cy, r, 'cm')
        cv.rect(14, 2, 12, 2, 'cm')
        rnd = random.Random(2)
        for k in range(5):
            x = 15 + k * 2 + 1
            y = 5 + (f + rnd.randrange(4)) % 3
            cv.put(x, y, 'cyan')
        if f % 6 < 4:
            cv.put(15, 19 + (f % 6) // 2, 'cyan')  # tears
            cv.put(25, 19 + ((f + 2) % 6) // 2, 'cyan')
        fs.append(cv)
    save(fs, 'sad-rain-neko', 'inchat', 140)


def heart_neon():
    HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...']
    fs = []
    for f in range(10):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        s = 3 if f % 5 in (0, 1) else 2
        hw, hh = 7 * s, 6 * s
        x0, y0 = (W - hw) // 2, (H - hh) // 2
        pts = [(x0 + i * s + a, y0 + j * s + b) for j, row in enumerate(HEART) for i, ch in enumerate(row) if ch == '#' for a in range(s) for b in range(s)]
        cv.halo(pts, 'red', 0.35 if s == 3 else 0.2, 3)
        for (x, y) in pts:
            cv.put(x, y, 'red')
        cv.put(x0 + s, y0 + s, 'pink')
        for k in range(4):
            a = f / 10 * math.tau + k * math.tau / 4
            cv.put(W / 2 + 15 * math.cos(a), H / 2 + 11 * math.sin(a), 'mag' if k % 2 else 'pink')
        fs.append(cv)
    save(fs, 'heart-neon', 'inchat', 120)


def eating_ramen():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        for j in range(8):
            w = 24 - j * 1.6
            cv.rect(20 - w / 2, 18 + j, w, 1, 'red' if j > 1 else 'fg')
        cv.hline(9, 31, 18, 'yel')
        lift = [0, 1, 2, 3, 4, 5, 5, 5, 4, 2, 1, 0][f]
        cx = 22
        cv.rect(cx, 2 + 5 - lift, 1, 12, 'yel')
        cv.rect(cx + 3, 1 + 5 - lift, 1, 12, 'yel')
        for k in range(3):
            x = cx + k
            for y in range(13 - lift, 18):
                cv.put(x + (y % 2), y, 'win')
        for k, x0 in enumerate((12, 30)):
            for s in range(4):
                y = 15 - s * 2 - (f % 3) * 0.6
                cv.put(x0 + round(math.sin(s + f / 2 + k)), y, 'cm')
        fs.append(cv)
    save(fs, 'eating-ramen-food', 'inchat', 120)


def fireworks(name, colors, seed):
    fs = []
    bursts = [(10, 9, 0), (28, 7, 5), (20, 12, 10)]
    for f in range(16):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'bgd', 'sky1')
        city(cv, seed, base=32, frame=f)
        for k, (bx, by, t0) in enumerate(bursts):
            t = (f - t0) % 16
            col = colors[k % len(colors)]
            if t < 3:
                cv.put(bx, H - 6 - t * (H - 6 - by) / 3, 'fgd')
            elif t < 9:
                r = (t - 2) * 1.6
                for a in range(12):
                    ang = a * math.tau / 12
                    cv.put(bx + r * math.cos(ang), by + r * math.sin(ang) + (t - 3) * 0.3, col if t < 7 else 'cm')
                if t < 5:
                    cv.put(bx, by, 'white')
        fs.append(cv)
    save(fs, name, 'inchat', 90)


def what_neon():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        on = f not in (3, 5, 9)
        Q = ['.####.', '##..##', '....##', '...##.', '..##..', '..##..', '......', '..##..']
        col = 'yel' if on else 'ed'
        pts = [(3 + i * 2 + a, 6 + j * 2 + b) for j, row in enumerate(Q) for i, ch in enumerate(row) if ch == '#' for a in range(2) for b in range(2)]
        if on:
            cv.halo(pts, 'yel', 0.3, 2.5)
        for (x, y) in pts:
            cv.put(x, y, col)
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 16, 4, NEKO_BLINK if f in (6, 7) else NEKO, tail=f // 3)
        fs.append(cv)
    save(fs, 'what-neon-question', 'inchat', 130)


def angry_neko():
    fs = []
    for f in range(10):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, (60, 30, 45) if False else 'sky1', 'bgd')
        cv.rect(0, 26, W, 4, 'hl')
        shake = [0, 1, 0, -1][f % 4]
        neko(cv, 8 + shake, 4, NEKO_ANGRY, tail=2)
        # steam puffs and an anger mark
        for k, x in enumerate((7, 32)):
            y = 12 - (f + k * 3) % 7
            cv.rect(x, y, 2, 2, 'fgd' if y > 4 else 'cm')
        if f % 4 < 2:
            for (dx, dy) in [(0, 0), (2, 0), (0, 2), (2, 2), (1, 1)]:
                cv.rect(33 + dx * 1.5, 1 + dy * 1.5, 2, 2, 'red')
        fs.append(cv)
    save(fs, 'angry-neko', 'inchat', 110)


def dance_equalizer():
    fs = []
    rnd = random.Random(8)
    heights = [[rnd.randint(3, 16) for _ in range(9)] for _ in range(12)]
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky2', 'bgd')
        for k, h in enumerate(heights[f]):
            x = 3 + k * 4
            for j in range(h):
                col = 'grn' if j < 6 else ('yel' if j < 11 else 'red')
                cv.rect(x, 26 - j * 1.5, 3, 1, col)
        # disco ball sparkles
        cv.circle(20, 3, 2, 'fgd')
        for k in range(5):
            a = f / 12 * math.tau + k * 1.3
            cv.put(20 + 14 * math.cos(a), 6 + 4 * abs(math.sin(a)), ['cyan', 'mag', 'yel', 'blue', 'pink'][k])
        fs.append(cv)
    save(fs, 'dance-music-equalizer', 'inchat', 110)


def ok_neon():
    fs = []
    for f in range(10):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky1', 'bgd')
        on = f not in (6,)
        neon_sign(cv, 14, 4, 'OK', 'grn', on=on)
        # a check mark that draws itself
        pts = [(12, 18), (13, 19), (14, 20), (15, 21), (16, 20), (17, 19), (18, 18), (19, 17), (20, 16), (21, 15), (22, 14), (23, 13), (24, 12), (25, 11), (26, 10)]
        n = min(len(pts), (f + 1) * 3)
        for (x, y) in pts[:n]:
            cv.rect(x, y, 2, 2, 'grn')
        if n == len(pts):
            cv.halo([(x + a, y + b) for (x, y) in pts for a in range(2) for b in range(2)], 'grn', 0.3, 2)
        fs.append(cv)
    save(fs, 'ok-neon-check', 'inchat', 120)


def morning_coffee():
    fs = []
    for f in range(12):
        cv = Canvas()
        # a window with sunrise behind
        cv.rect(0, 0, W, H, 'bgd')
        cv.rect(4, 2, 32, 16, 'ed')
        for y in range(3, 17):
            t = (y - 3) / 13
            a, b = C['sky2'], C['dawn']
            col = tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3))
            cv.hline(5, 34, y, col)
        cv.circle(26, 14, 3, 'yel')
        cv.rect(19, 3, 1, 14, 'ed')
        cv.hline(5, 34, 10, 'ed')
        cv.rect(0, 22, W, 8, 'hl')
        # mug + steam
        cv.rect(4, 18, 9, 8, 'fg')
        cv.rect(5, 19, 7, 1, 'org')
        cv.rect(13, 20, 2, 1, 'fg'); cv.rect(14, 21, 1, 2, 'fg'); cv.rect(13, 23, 2, 1, 'fg')
        for k, x0 in enumerate((6, 9)):
            for s in range(4):
                y = 15 - s * 2 - (f % 3) * 0.6
                cv.put(x0 + round(math.sin(s + f / 2 + k * 2)), y, 'fgd' if s < 2 else 'cm')
        neko(cv, 16, 4, NEKO_BLINK if f in (4, 5) else NEKO, tail=f // 4)
        fs.append(cv)
    save(fs, 'morning-coffee-neko', 'inchat', 140)


def night_moon_neko():
    fs = []
    for f in range(14):
        cv = Canvas('bg')
        cv.vgrad(0, 24, 'bgd', 'sky1')
        stars(cv, 12, 16, f, 18)
        cv.halo([(33 + dx, 8 + dy) for dx in range(-6, 7) for dy in range(-6, 7) if dx * dx + dy * dy <= 36], 'fg', 0.18, 3)
        cv.circle(33, 8, 6, 'fg')
        cv.put(31, 6, 'fgd'); cv.put(35, 10, 'fgd')
        cv.rect(0, 24, W, 6, 'hl')
        neko(cv, 1, 2, NEKO_BLINK if f in (8, 9) else NEKO, tail=f // 4)
        if f % 7 < 4:
            z = f % 7
            cv.text(24 + z % 3, 16 - z * 2, 'Z', 'cm')
        fs.append(cv)
    save(fs, 'night-moon-neko', 'inchat', 160)


def cute_neko():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'sky2', 'bgd')
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 8, 4 - (1 if f % 6 in (1, 2) else 0), NEKO_HAPPY if f % 6 < 4 else NEKO_BLINK, tail=f // 2)
        # blush + sparkles
        for k, (x, y) in enumerate([(6, 9), (33, 6), (12, 4), (35, 16), (4, 19), (24, 3)]):
            if (f + k) % 4 < 2:
                cv.put(x, y, 'yel'); cv.put(x - 1, y, 'yel'); cv.put(x + 1, y, 'yel'); cv.put(x, y - 1, 'yel'); cv.put(x, y + 1, 'yel')
            else:
                cv.put(x, y, 'pink')
        fs.append(cv)
    save(fs, 'cute-neko-sparkle', 'inchat', 130)


def wow_neon():
    fs = []
    for f in range(12):
        cv = Canvas('bgd')
        cv.vgrad(0, 30, 'bgd', 'sky2')
        on = f not in (2, 4)
        neon_sign(cv, 9, 2, 'WOW!', 'cyan', on=on)
        cv.rect(0, 26, W, 4, 'hl')
        neko(cv, 8, 8, NEKO_WOW, tail=f // 3)
        fs.append(cv)
    save(fs, 'wow-amazing-neon', 'inchat', 120)


ALL = [night_city_rain, morning_sunrise_train, afternoon_vending_neko, evening_lanterns, typing_terminal, listening_music_cassette,
       thinking_neko, ramen_steam, rooftop_neko_night, hi_neko, sad_rain, heart_neon, eating_ramen,
       lambda: fireworks('clap-fireworks', ['mag', 'cyan', 'yel'], 51), what_neon, angry_neko, dance_equalizer, ok_neon,
       morning_coffee, night_moon_neko, cute_neko, wow_neon]

if __name__ == '__main__':
    only = sys.argv[1:]
    for fn in ALL:
        name = getattr(fn, '__name__', '')
        if not only or any(o in name for o in only):
            STATE.update(mode='dark', neko=False)
            fn()
            if STATE['neko']:  # it drew the neko: draw it again in the white coat
                STATE.update(mode='light')
                fn()
