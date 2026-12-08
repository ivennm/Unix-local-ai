# Draws the Night Sakura theme's pixel-art GIFs into build/theme-gifs/sakura-night/{inchat,outchat}.
# Sumi-e ink style with a fox mascot, built like Tokyo Night's neko and Sakura's bunny (same eyes, blush
# and mouth; it reuses make-sakura-gifs.py's drawing helpers). Every GIF is saved twice:
#   "<name>-dark.gif":  a white spirit fox (kitsune) with pink markings under a moonlit black sky
#   "<name>-light.gif": an ink-black fox with a white muzzle on rice paper, under a black ink moon
# The app shows the one for its current mode (src/themeGifs.js). File names are the keywords it matches on.
#
#   python scripts/make-sakura-night-gifs.py        (needs Pillow: pip install pillow)
import importlib.util
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('sk', os.path.join(HERE, 'make-sakura-gifs.py'))
sk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sk)
tn, C, W, H = sk.tn, sk.C, sk.W, sk.H
sk.ROOT = os.path.join(HERE, '..', 'build', 'theme-gifs', 'sakura-night')
MODE = sk.MODE
line, blossom, branch, petals, sparkle, heart, save = sk.line, sk.blossom, sk.branch, sk.petals, sk.sparkle, sk.heart, sk.save

# Scene colors per mode, from src/themes/sakura-night.css.
SCENES = {
    'dark': {
        'sky1': (14, 13, 15), 'sky2': (31, 28, 33), 'ground': (24, 22, 26), 'ground2': (58, 52, 62),
        'branch': (201, 196, 203), 'petal': (240, 96, 159), 'petal2': (255, 170, 205), 'glow': (255, 214, 232),
        'moon': (244, 241, 234), 'cloud': (95, 90, 98), 'cloud2': (60, 56, 63), 'paper': (244, 241, 234),
        'ink': (154, 147, 156), 'water': (22, 26, 34), 'ripple': (70, 76, 92), 'koi': (240, 120, 90), 'koi2': (244, 241, 234),
        'lan': (236, 79, 154), 'lanlite': (255, 190, 220), 'seal': (224, 85, 155), 'spark': (244, 241, 234),
        'heart': (236, 79, 154), 'tea': (124, 199, 154), 'bowl': (60, 56, 63), 'wood': (90, 82, 95),
        'inari': (214, 150, 70), 'rice': (244, 241, 234), 'mist': (60, 56, 63), 'sun': (236, 79, 154),
        'stroke': (244, 241, 234), 'edge': (95, 90, 98), 'note': (240, 96, 159),
    },
    'light': {
        'sky1': (243, 241, 238), 'sky2': (233, 230, 225), 'ground': (226, 222, 216), 'ground2': (21, 19, 21),
        'branch': (21, 19, 21), 'petal': (214, 59, 134), 'petal2': (238, 110, 170), 'glow': (255, 220, 236),
        'moon': (21, 19, 21), 'cloud': (189, 183, 176), 'cloud2': (214, 209, 202), 'paper': (251, 250, 248),
        'ink': (21, 19, 21), 'water': (222, 226, 228), 'ripple': (160, 160, 168), 'koi': (214, 80, 60), 'koi2': (21, 19, 21),
        'lan': (214, 59, 134), 'lanlite': (255, 200, 225), 'seal': (214, 59, 134), 'spark': (214, 59, 134),
        'heart': (214, 59, 134), 'tea': (110, 160, 90), 'bowl': (21, 19, 21), 'wood': (120, 110, 100),
        'inari': (200, 140, 60), 'rice': (251, 250, 248), 'mist': (214, 209, 202), 'sun': (214, 59, 134),
        'stroke': (21, 19, 21), 'edge': (143, 136, 144), 'note': (214, 59, 134),
    },
}

# ---------- the fox ----------
# W: coat, F: white muzzle/chest/tail tip, I: inner ears, K: the kitsune's flame mark, P: blush and mouth.
FOX_PALS = {
    'dark': {'O': (132, 124, 140), 'W': (214, 208, 220), 'F': (255, 255, 255), 'I': (236, 79, 154),
             'K': (236, 79, 154), 'P': (255, 160, 200), 'E': (40, 30, 40), 'H': (255, 255, 255), 'N': (60, 40, 50)},
    'light': {'O': (21, 19, 21), 'W': (44, 40, 46), 'F': (251, 250, 248), 'I': (214, 59, 134),
              'K': (214, 59, 134), 'P': (240, 150, 190), 'E': (251, 250, 248), 'H': (214, 59, 134), 'N': (21, 19, 21)},
}


def _sym(half):  # 12 columns, the 12th is the middle: mirror into 23
    return [r + r[:11][::-1] for r in half]


EAR_UP = [
    '...O........',
    '...OO.......',
    '..OIO.......',
    '..OIIO......',
    '..OIIO......',
    '.OIIIWO.....',
    '.OIIWWWOOOOO',
]
EAR_FLAT = [  # sad: ears pressed down and out
    '............',
    '............',
    '............',
    'OOO.........',
    'OIIOO.......',
    '.OIIIOO.....',
    '..OOWWWOOOOO',
]
EARS = {
    'up': _sym(EAR_UP),
    'flat': _sym(EAR_FLAT),
    # the right ear flicks outward
    'tilt': [l[:12] + r for l, r in zip(_sym(EAR_UP), [
        '..........O',
        '........OO.',
        '.......OIO.',
        '......OIIO.',
        '......OIIO.',
        '.....OWIIIO',
        'OOOOOWWWIIO',
    ])],
}


def fox_rows(eyes='open', ears='up'):
    e = tn.EYES[eyes]
    left, right = e if isinstance(e, tuple) else (e, [row[::-1] for row in e])
    rows = EARS[ears] + [
        '.O' + 'W' * 19 + 'O.',
        '.O' + 'W' * 9 + 'K' + 'W' * 9 + 'O.',
        '.O' + 'W' * 8 + 'KKK' + 'W' * 8 + 'O.',
        '.O' + 'WWWW' + left[0] + 'WWWWW' + right[0] + 'WWWW' + 'O.',
        '.O' + 'WWWW' + left[1] + 'WWWWW' + right[1] + 'WWWW' + 'O.',
        '.O' + 'WWW' + 'P' + left[2] + 'WFNFW' + right[2] + 'P' + 'WWW' + 'O.',
        'OF' + 'FFF' + 'PP' + 'FFF' + 'NPN' + 'FFF' + 'PP' + 'FFF' + 'FO',  # cheek tufts
        '.O' + 'F' * 19 + 'O.',
        '..O' + 'F' * 17 + 'O..',
        '...O' + 'F' * 15 + 'O...',
        '....OO' + 'F' * 11 + 'OO....',
        '.....O' + 'WWWFFFFFWWW' + 'O.....',
        '.....O' + 'WWFFFFFFFWW' + 'O.....',
        '.....O' + 'WWOFFFFFOWW' + 'O.....',
        '.....' + 'O' * 13 + '.....',
    ]
    assert len(rows) == 22 and all(len(r) == 23 for r in rows), [len(r) for r in rows]
    return rows


# A big fluffy tail with a white tip, standing up beside the body; frame 1 swishes the tip.
TAIL0 = [
    '....OOO...',
    '...OFFFO..',
    '..OFFFFFO.',
    '..OFFFFFO.',
    '..OWFFFWO.',
    '.OWWWWWWO.',
    '.OWWWWWWO.',
    '.OWWWWWO..',
    'OWWWWWWO..',
    'OWWWWWO...',
    'OWWWWO....',
    'OWWWO.....',
    'OOOO......',
]
TAIL1 = ['.' + r[:-1] for r in TAIL0[:5]] + TAIL0[5:]
PUFFED = [  # angry: the tail fluffs up
    '..O.O.O...',
    '...OFFFO..',
    '.OFFFFFFO.',
    'OFFFFFFFFO',
    '.OWFFFFWO.',
    'OWWWWWWWWO',
    '.OWWWWWWO.',
    'OWWWWWWWO.',
    'OWWWWWWO..',
    'OWWWWWWO..',
    'OWWWWWO...',
    'OWWWWO....',
    'OOOOO.....',
]
PAW = ['.OOO.', 'OWWWO', 'OWFWO', 'OWWWO', '.OOO.']


def fpal():
    return FOX_PALS[MODE['mode']]


def fox(cv, x, y, eyes='open', ears='up', tail=0, left=False):
    # 23x22 standing on y + 20 (its ears start a row above y); the tail adds 5 columns on the right,
    # or on the left when left=True.
    t = PUFFED if tail == 'puff' else (TAIL0, TAIL1)[tail % 2]
    if left:
        cv.sprite(x - 5, y + 7, t, fpal(), flip=True)
    else:
        cv.sprite(x + 18, y + 7, t, fpal())
    cv.sprite(x, y - 1, fox_rows(eyes, ears), fpal())


# ---------- scene helpers ----------

def new():
    cv = sk.Canvas('bgd')
    cv.vgrad(0, H, 'sky1', 'sky2')
    return cv


def ground(cv, y=26):
    cv.rect(0, y, W, H - y, 'ground')
    cv.hline(0, W, y, 'ground2')


def moon(cv, x, y, r=5):
    pts = [(x + dx, y + dy) for dx in range(-r, r + 1) for dy in range(-r, r + 1) if dx * dx + dy * dy <= r * r]
    if MODE['mode'] == 'dark':
        cv.halo(pts, 'moon', 0.2, 3)
    cv.circle(x, y, r, 'moon')


def ink_clouds(cv, f, y, seed=1):
    rnd = random.Random(seed)
    for k in range(3):
        x0, w, yy = rnd.randrange(-10, 40), rnd.randrange(8, 14), y + k * 3
        x = (x0 + f * (0.5 + k * 0.25)) % (W + 20) - 14
        cv.rect(x, yy, w, 1, 'cloud')
        cv.rect(x + 2, yy - 1, w - 5, 1, 'cloud2')


def ink_branch(cv):
    branch(cv, [(41, 1), (30, 3), (20, 2), (12, 5)], [(30, 3, True), (22, 2, False), (14, 5, True), (36, 2, False), (26, 5, False)], w=1)


# ---------------- outchat: the sidebar ----------------

def night_moon_fox():
    fs = []
    for f in range(20):
        cv = new()
        moon(cv, 28, 10, 7)
        ink_clouds(cv, f, 9, 3)
        ink_branch(cv)
        ground(cv)
        petals(cv, f, 5, 31)
        fox(cv, 1, 5, 'blink' if f in (12, 13) else 'open', tail=f // 5)
        fs.append(cv)
    save(fs, 'night-moon-fox', 'outchat', 140)


def morning_mist_fox():
    fs = []
    for f in range(20):
        cv = new()
        # a rising sun stamped like a seal, with mist drifting across
        sy = 12 - f * 0.15
        cv.circle(30, sy, 5, 'sun')
        for k in range(3):
            x = (f * (0.6 + k * 0.3) + k * 13) % (W + 16) - 12
            cv.rect(x, 14 + k * 3, 14, 1, 'mist')
        ground(cv)
        fox(cv, 2, 5, 'blink' if f in (6, 7) else 'happy' if f > 14 else 'open', tail=f // 4)
        fs.append(cv)
    save(fs, 'morning-mist-sun-fox', 'outchat', 140)


def evening_lantern_fox():
    fs = []
    for f in range(16):
        cv = new()
        ink_branch(cv)
        sway = round(math.sin(f / 16 * math.tau))
        x, y = 31 + sway, 6
        cv.put(31, 4, 'branch')
        cv.put(31, 5, 'branch')
        pts = [(i, j) for i in range(x - 3, x + 4) for j in range(y, y + 9)]
        cv.halo(pts, 'lan', 0.35, 3)
        cv.rect(x - 3, y, 7, 9, 'lan')
        cv.hline(x - 3, x + 3, y + 3, 'lanlite')
        cv.hline(x - 3, x + 3, y + 6, 'lanlite')
        cv.rect(x - 2, y - 1, 5, 1, 'ink')
        cv.rect(x - 2, y + 9, 5, 1, 'ink')
        ground(cv)
        petals(cv, f, 4, 13)
        fox(cv, 1, 5, 'happy' if f % 8 < 5 else 'blink', tail=f // 4)
        fs.append(cv)
    save(fs, 'evening-lantern-fox', 'outchat', 140)


KOI = [  # facing left; '#' body, '%' its spots, '$' fins and tail
    '..##.....',
    '.####..$.',
    '#%##%#$$$',
    '.####..$.',
    '..##.....',
]


def koi_pond():
    fs = []
    for f in range(24):
        cv = new()
        moon(cv, 31, 4, 3)
        ink_branch(cv)
        cv.rect(0, 11, W, 19, 'water')
        for k, w in enumerate((7, 5, 3)):  # the moon's reflection, broken by the water
            x = 31 - w // 2 + (1 if (f // 3 + k) % 2 else 0)
            cv.hline(x, x + w - 1, 13 + k * 2, 'moon')
        r = f % 12 / 2  # rings spreading from where a petal landed
        if r >= 1:
            cv.hline(10 - r, 10 + r, 20 - r // 2, 'ripple')
            cv.hline(10 - r, 10 + r, 20 + r // 2, 'ripple')
            cv.put(10 - r - 1, 20, 'ripple')
            cv.put(10 + r + 1, 20, 'ripple')
        for k, (col, spot) in enumerate((('koi', 'koi2'), ('koi2', 'koi'))):  # two koi chasing round the pond
            t = f / 24 * math.tau + k * math.pi
            x, y = 20 + 12 * math.cos(t), 21 + 4 * math.sin(t)
            right = math.sin(t) < 0  # moving toward +x
            cv.sprite(round(x) - 4, round(y) - 2, KOI, {'#': col, '%': spot, '$': 'ripple'}, flip=right)
        for (x0, y0) in ((8, 13), (30, 27)):  # petals floating on the water
            blossom(cv, (x0 + f // 3) % W, y0)
        fs.append(cv)
    save(fs, 'koi-pond-night', 'outchat', 120)


def thinking_enso_fox():
    fs = []
    for f in range(20):
        cv = new()
        ground(cv)
        petals(cv, f, 4, 7)
        fox(cv, -1, 5, 'blink', tail=f // 5)
        # an enso (zen brush circle) drawing itself
        n = min(f, 16)
        for k in range(n * 3):
            a = -math.pi / 2 + k / 48 * math.tau * 0.92
            w = 1 if k % 4 else 2
            cv.rect(31 + 6 * math.cos(a), 10 + 6 * math.sin(a), w, 1, 'stroke')
        fs.append(cv)
    save(fs, 'thinking-enso-fox', 'outchat', 120)


def writing_brush_fox():
    fs = []
    for f in range(24):
        cv = new()
        ground(cv)
        # a hanging scroll with brush strokes appearing top to bottom
        cv.rect(1, 2, 11, 22, 'paper')
        cv.rect(0, 1, 13, 1, 'wood')
        cv.rect(0, 24, 13, 1, 'wood')
        n = min(f, 18)
        for k in range(n):
            col, row = k // 9, k % 9
            cv.rect(8 - col * 5, 4 + row * 2, 2 if row % 3 else 1, 1, 'ink')
        fox(cv, 13, 5, 'blink' if f % 10 in (6, 7) else 'open', tail=f // 4)
        line(cv, 15, 19, 11 + (f % 2), 15, 'wood', 1)  # the brush
        cv.put(11 + (f % 2), 15, 'ink')
        fs.append(cv)
    save(fs, 'writing-typing-brush-fox', 'outchat', 140)


def listening_music_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        bob = 1 if f % 4 < 2 else 0
        fox(cv, 8, 5 + bob, 'happy', ears='tilt' if f % 4 < 2 else 'up', tail=f // 2)
        for k, (x0, c) in enumerate([(4, 'note'), (36, 'petal2'), (3, 'petal')]):
            y = 20 - ((f + k * 4) % 12) * 1.6
            x = x0 + round(math.sin((f + k * 3) / 2))
            if y > 0:
                cv.rect(x, y, 1, 3, c)
                cv.put(x - 1, y + 2, c)
                cv.put(x + 1, y, c)
        fs.append(cv)
    save(fs, 'listening-music-fox', 'outchat', 120)


# ---------------- inchat: reactions and greetings ----------------

def hi_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        petals(cv, f, 4, 2)
        fox(cv, 6, 5, 'happy', ears='tilt' if f % 4 < 2 else 'up', tail=f // 2, left=True)
        cv.sprite(27 + (1 if f % 4 < 2 else 0), 13 - (f % 2), PAW, fpal())
        blossom(cv, 34, 7, big=True)
        fs.append(cv)
    save(fs, 'hi-fox-wave', 'inchat', 140)


def ok_seal():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        fox(cv, 4, 5, 'happy' if f >= 6 else 'open', tail=f // 3, left=True)
        # a seal stamp comes down, then leaves a red seal with a check mark on the paper
        cv.rect(27, 13, 12, 12, 'paper')
        if f < 4:
            cv.rect(29, 2 + f * 2, 8, 4, 'wood')
            cv.rect(29, 6 + f * 2, 8, 2, 'seal')
        else:
            cv.rect(29, 15, 8, 8, 'seal')
            for (x, y) in ((30, 19), (31, 20), (32, 21), (33, 20), (34, 19), (35, 18)):
                cv.put(x, y, 'paper')
        fs.append(cv)
    save(fs, 'ok-yes-seal-fox', 'inchat', 130)


def wow_ink():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        fox(cv, 7, 5, 'wow', tail=f // 3)
        # an ink splash that blooms into a flower
        t = f % 12
        for (x, y) in ((4, 8), (36, 5)):
            if t < 4:
                cv.circle(x, y, 1 + t * 0.5, 'stroke')
            else:
                blossom(cv, x, y, big=t > 6)
        for k, (x, y) in enumerate([(19, 1), (3, 18), (38, 22)]):
            sparkle(cv, x, y, (f + k) % 3 == 0, 'spark')
        fs.append(cv)
    save(fs, 'wow-amazing-fox', 'inchat', 120)


def sad_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        fox(cv, 11, 7, 'open', ears='flat', tail=0)
        # an ink drop falls and ripples, petals drifting down
        t = f % 12
        if t < 4:
            cv.put(5, 4 + t * 4, 'stroke')
        else:
            r = (t - 4) * 0.6
            for a in range(14):
                ang = a * math.tau / 14
                cv.put(5 + r * 1.5 * math.cos(ang), 24 + r * 0.5 * math.sin(ang), 'ripple' if MODE['mode'] == 'dark' else 'cloud')
        petals(cv, f, 3, 4)
        if f % 6 < 4:
            cv.put(17, 21 + (f % 6) // 2, 'ripple' if MODE['mode'] == 'dark' else 'cloud')
            cv.put(27, 21 + ((f + 2) % 6) // 2, 'ripple' if MODE['mode'] == 'dark' else 'cloud')
        fs.append(cv)
    save(fs, 'sad-fox', 'inchat', 140)


def angry_fox():
    fs = []
    for f in range(10):
        cv = new()
        ground(cv)
        shake = [0, 1, 0, -1][f % 4]
        fox(cv, 7 + shake, 5, 'angry', tail='puff')
        for k, x in enumerate((2, 37)):
            y = 12 - (f + k * 3) % 7
            cv.rect(x, y, 2, 2, 'cloud')
        if f % 4 < 2:
            for (dx, dy) in [(0, 0), (2, 0), (0, 2), (2, 2), (1, 1)]:
                cv.rect(34 + dx * 1.5, 1 + dy * 1.5, 2, 2, 'seal')
        fs.append(cv)
    save(fs, 'angry-fox', 'inchat', 110)


def heart_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        fox(cv, 4, 5, 'happy', tail=f // 2, left=True)
        s = 2 if f % 6 in (0, 1) else 1
        hx, hy = 33 - 3 * s, 10 - 3 * s
        pts = [(hx + i * s + a, hy + j * s + b) for j, row in enumerate(['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'])
               for i, ch in enumerate(row) if ch == '#' for a in range(s) for b in range(s)]
        if MODE['mode'] == 'dark':
            cv.halo(pts, 'heart', 0.3, 2)
        heart(cv, hx, hy, s)
        fs.append(cv)
    save(fs, 'heart-love-fox', 'inchat', 130)


def eating_inari():
    fs = []
    for f in range(16):
        cv = new()
        ground(cv)
        fox(cv, 3, 5, 'happy' if f % 8 >= 4 else 'open', tail=f // 2, left=True)
        # inari sushi (a fox's favorite): golden tofu pouches with rice, eaten one by one
        cv.rect(25, 21, 15, 3, 'bowl')
        left = 3 - (f // 5) % 4
        for k in range(left):
            x = 26 + k * 5
            cv.rect(x, 17, 4, 4, 'inari')
            cv.rect(x + 1, 16, 2, 1, 'rice')
        if left < 3 and f % 5 < 2:
            for (dx, dy) in ((-2, -2), (2, -3), (0, -4)):
                cv.put(24 + dx, 16 + dy, 'rice')
        fs.append(cv)
    save(fs, 'eating-food-inari-fox', 'inchat', 130)


def cute_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        fox(cv, 8, 5 - (1 if f % 6 in (1, 2) else 0), 'happy' if f % 6 < 4 else 'blink', tail=f // 2)
        for k, (x, y) in enumerate([(4, 8), (37, 4), (5, 18), (39, 14), (2, 24)]):
            if (f + k) % 4 < 2:
                heart(cv, x - 3, y - 2, 1, 'petal') if k % 2 else sparkle(cv, x, y, True, 'spark')
            else:
                cv.put(x, y, 'petal2')
        fs.append(cv)
    save(fs, 'cute-blush-fox', 'inchat', 130)


def clap_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        hop = [0, 1, 2, 3, 2, 1, 0, 0, 0, 0, 0, 0][f]
        fox(cv, 8, 5 - hop, 'happy', ears='tilt' if hop else 'up', tail=f)
        t = f % 12
        for a in range(10):
            ang = a * math.tau / 10
            r = 4 + t * 1.6
            x, y = 19 + r * math.cos(ang), 13 + r * 0.7 * math.sin(ang)
            if t < 9 and not (7 < x < 37 and 2 < y < 26):
                cv.put(x, y, 'petal' if a % 2 else 'petal2')
        fs.append(cv)
    save(fs, 'clap-yay-petals-fox', 'inchat', 100)


def what_fox():
    fs = []
    Q = ['.####.', '##..##', '....##', '...##.', '..##..', '..##..', '......', '..##..']
    for f in range(12):
        cv = new()
        ground(cv)
        for j, row in enumerate(Q):
            for i, ch in enumerate(row):
                if ch == '#':
                    cv.rect(1 + i * 2, 5 + j * 2, 2, 2, 'seal')
        fox(cv, 12, 5, 'blink' if f in (6, 7) else 'open', ears='tilt' if f % 6 < 3 else 'up', tail=f // 3)
        fs.append(cv)
    save(fs, 'what-huh-fox', 'inchat', 130)


def dance_fox():
    fs = []
    for f in range(12):
        cv = new()
        ground(cv)
        hop = [0, 2, 3, 2, 0, 0][f % 6]
        fox(cv, 8 + (1 if f % 12 < 6 else -1), 5 - hop, 'happy', ears='tilt' if f % 6 < 3 else 'up', tail=f)
        for k, (x0, c) in enumerate([(3, 'petal'), (38, 'note'), (1, 'petal2'), (37, 'petal')]):
            y = 22 - ((f + k * 3) % 12) * 1.8
            if y > 0:
                cv.rect(x0, y, 1, 3, c)
                cv.put(x0 - 1, y + 2, c)
                cv.put(x0 + 1, y, c)
        fs.append(cv)
    save(fs, 'dance-music-fox', 'inchat', 110)


def morning_matcha():
    fs = []
    for f in range(12):
        cv = new()
        cv.circle(33, 6, 4, 'sun')
        ink_branch(cv)
        ground(cv, 24)
        fox(cv, 5, 3, 'blink' if f in (4, 5) else 'open', tail=f // 3, left=True)
        # a bowl of matcha with steam
        cv.rect(27, 20, 10, 2, 'tea')
        cv.rect(27, 22, 10, 2, 'bowl')
        cv.rect(28, 24, 8, 1, 'bowl')
        for k, x0 in enumerate((29, 33)):
            for s in range(3):
                y = 18 - s * 2 - (f % 3) * 0.6
                cv.put(x0 + round(math.sin(s + f / 2 + k * 2)), y, 'ink' if MODE['mode'] == 'light' else 'cloud')
        fs.append(cv)
    save(fs, 'morning-matcha-fox', 'inchat', 140)


def night_sleepy_fox():
    fs = []
    for f in range(14):
        cv = new()
        rnd = random.Random(12)
        for k in range(12):
            x, y = rnd.randrange(W), rnd.randrange(16)
            if (f + k) % 5:
                cv.put(x, y, 'ink')
        moon(cv, 32, 8, 5)
        ground(cv, 24)
        fox(cv, 5, 3, 'blink', ears='flat' if f % 14 < 7 else 'up', tail=0, left=True)
        if f % 7 < 4:
            z = f % 7
            cv.text(28 + z % 3, 19 - z * 2, 'Z', 'ink')
        fs.append(cv)
    save(fs, 'night-sleepy-fox', 'inchat', 160)


ALL = [night_moon_fox, morning_mist_fox, evening_lantern_fox, koi_pond, thinking_enso_fox, writing_brush_fox, listening_music_fox,
       hi_fox, ok_seal, wow_ink, sad_fox, angry_fox, heart_fox, eating_inari, cute_fox, clap_fox, what_fox, dance_fox,
       morning_matcha, night_sleepy_fox]

if __name__ == '__main__':
    only = sys.argv[1:]
    for fn in ALL:
        if not only or any(o in fn.__name__ for o in only):
            for mode in ('dark', 'light'):
                MODE['mode'] = mode
                C.update(SCENES[mode])
                fn()
