"""Draws the Kitchen's pixel art: src/renderer/assets/kitchen.png + kitchen.json (sprite sheet) and faces.png (portraits).
Run: python tools/art/kitchen.py   (needs Pillow and numpy, developer's machine only)"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).parents[2]
ASSETS = ROOT / "src/renderer/assets"
FRAMES = range(8)
C = {k: tuple(int(v[i:i + 2], 16) for i in (0, 2, 4)) for k, v in dict(
    ink="1c1a14", soot="24140f", floor_a="8c5236", floor_b="a96a40", umber="3a2018", bark="5a3324", clay="7c4630", brown="8a5a2b", brick="9c4a34", tan="d0904e",
    sand="e8cf96", cream="f1e7cc", white="fff6dc", gold="e9a820", sun="ffd06a", amber="ffab45", orange="f0762e", red="e0364c",
    rust="b2503c", rust_d="7f3329", plum="7a2a48", plum_d="4a2147", navy="1a2c68", dusk="34478a", sky="6a9ad8", pale="b8dcf0",
    teal="3e8a74", teal_d="1f5c50", leaf="9ad652", grass="459140", forest="1f4f34", slate="6a6a98", mist="a8a0b8", steel="8d93a6", iron="454553",
    skin1="f2b48a", skin2="d08e5c", skin3="8f5636", skin4="5f3727", pink="ef8fa0").items()}


class Pad:
    """A small drawing surface with colour names and an ink outline."""

    def __init__(self, w, h):
        self.im = Image.new("RGBA", (w, h))
        self.d = ImageDraw.Draw(self.im)

    def r(self, x, y, w, h, c):
        if w > 0 and h > 0:
            self.d.rectangle((x, y, x + w - 1, y + h - 1), fill=C[c])

    def rows(self, x, y, c, *spans):
        for i, (o, w) in enumerate(spans):
            self.r(x + o, y + i, w, 1, c)

    def e(self, x, y, w, h, c):
        self.d.ellipse((x, y, x + w - 1, y + h - 1), fill=C[c])

    def ln(self, x0, y0, x1, y1, c, w=1):
        self.d.line((x0, y0, x1, y1), fill=C[c], width=w)

    def outlined(self):
        a = np.pad(np.array(self.im)[..., 3] > 0, 1)
        grow = (a[:-2, 1:-1] | a[2:, 1:-1] | a[1:-1, :-2] | a[1:-1, 2:]) & ~a[1:-1, 1:-1]
        px = np.array(self.im)
        px[grow] = (*C["ink"], 255)
        return Image.fromarray(px)


# ---------- people ----------
HEADS = [  # head shape is index % 8; 8 to 15 are the same shapes in other colours
    dict(skin="skin1", hair="brown", dark="bark", scarf="gold"),  # big beard
    dict(skin="skin2", hair="soot", dark="umber", scarf="leaf"),  # long braid
    dict(skin="skin3", hair="ink", dark="ink", scarf="pale", frame="cream"),  # round glasses
    dict(skin="skin1", hair="orange", dark="rust", scarf="white"),  # curly hair
    dict(skin="skin4", hair="ink", dark="slate", scarf="pink"),  # side buns
    dict(skin="skin2", hair="mist", dark="slate", scarf="red"),  # moustache
    dict(skin="skin1", hair="sun", dark="tan", scarf="grass"),  # bob
    dict(skin="skin3", hair="ink", dark="ink", scarf="amber"),  # bald
    dict(skin="skin3", hair="soot", dark="ink", scarf="white"),
    dict(skin="skin1", hair="sun", dark="tan", scarf="red"),
    dict(skin="skin2", hair="brown", dark="bark", scarf="orange", frame="ink"),
    dict(skin="skin4", hair="mist", dark="slate", scarf="gold"),
    dict(skin="skin1", hair="plum", dark="pink", scarf="sun"),
    dict(skin="skin1", hair="soot", dark="ink", scarf="leaf"),
    dict(skin="skin2", hair="soot", dark="ink", scarf="sky"),
    dict(skin="skin1", hair="brown", dark="bark", scarf="pink"),
]
SHADE = dict(skin1="tan", skin2="brown", skin3="clay", skin4="umber")


def head(p, x, y, k, hat, blink=False, tight=False):
    """Head is 14 wide, 13 tall; (x, y) is its top left. Hair spills past the hat so the outline differs.
    tight pulls wide hair in, to fit a 24 px portrait."""
    h = HEADS[k]
    s, hair, dark = h["skin"], h["hair"], h["dark"]
    k %= 8
    if k == 1:  # braid down one side, behind
        for i in range(6):
            p.r(x + 13 + (i % 2), y + 6 + i * 3, 4, 3, hair if i % 2 else dark)
        p.r(x + 14, y + 24, 3, 2, "red")
    if k == 3:  # big curls
        for ox, oy, d in ((-5, 0, 7), (-6, 5, 7), (-4, 9, 6), (12, 0, 7), (13, 5, 7), (12, 9, 6)):
            if tight:
                ox += 2 if ox < 0 else -2
            p.e(x + ox, y + oy, d, d, hair)
            p.r(x + ox + 2, y + oy + 4, 2, 1, dark)
    if k == 4:  # two side buns
        for ox in (-4, 10) if tight else (-6, 13):
            p.e(x + ox, y - 1, 8, 8, hair)
            p.r(x + ox + 2, y + 1, 3, 1, dark)
    if k == 6:  # square bob
        p.r(x - 3, y, 20, 13, hair)
        p.r(x - 3, y + 10, 4, 3, dark)
        p.r(x + 13, y + 10, 4, 3, dark)
    p.r(x + 1, y, 12, 13, s)
    p.r(x, y + 1, 14, 11, s)
    p.r(x + 12, y + 2, 2, 10, SHADE[s])
    p.r(x + 2, y + 12, 11, 1, SHADE[s])
    if k in (0, 2, 5, 7):  # ears
        w = 3 if k == 7 else 2
        p.r(x - w + 1, y + 5, w, 4, s)
        p.r(x + 13, y + 5, w, 4, SHADE[s])
    if k in (0, 2, 5):
        p.r(x, y, 14, 3, hair)
        p.r(x, y + 3, 2, 2, hair)
        p.r(x + 12, y + 3, 2, 2, hair)
    if k in (1, 4):
        p.r(x, y, 14, 3, hair)
        p.r(x, y + 3, 5, 1, hair)
        p.r(x + 10, y + 3, 4, 1, hair)
    if k == 3:
        p.r(x, y, 14, 3, hair)
    if k == 6:
        p.r(x, y, 14, 4, hair)
    if k == 7:
        p.r(x + 3, y + 1, 4, 1, "tan" if s == "skin3" else "white")
        p.r(x + 2, y + 4, 4, 1, hair)
        p.r(x + 8, y + 4, 4, 1, hair)
    ex, ey = x + 3, y + 6
    if k == 2:
        for ox in (0, 7):
            p.r(x + 1 + ox, y + 4, 6, 6, h["frame"])
            p.r(x + 2 + ox, y + 5, 4, 4, "pale")
        p.r(x + 6, y + 6, 2, 1, h["frame"])
    for ox in (0, 6):
        if blink:
            p.r(ex + ox, ey + 1, 2, 1, "ink")
        else:
            p.r(ex + ox, ey, 2, 3, "ink")
            p.r(ex + ox, ey, 1, 1, "white")
    if k in (1, 3, 6) and s in ("skin1", "skin2"):
        p.r(x + 1, y + 9, 2, 1, "pink")
        p.r(x + 11, y + 9, 2, 1, "pink")
    if k == 0:  # beard past the jaw
        p.r(x - 1, y + 8, 16, 5, hair)
        p.rows(x, y + 13, hair, (0, 14), (1, 12), (2, 10), (3, 8), (5, 4))
        p.r(x + 4, y + 9, 6, 1, s)
        p.r(x + 5, y + 10, 4, 1, "rust")
        for ox in (3, 7, 10):
            p.r(x + ox, y + 13, 1, 2, dark)
    elif k == 5:
        p.rows(x, y + 9, hair, (3, 8), (0, 14), (-1, 5), (-1, 3))
        p.rows(x, y + 11, hair, (10, 5), (12, 3))
        p.r(x + 5, y + 11, 4, 1, "rust")
    else:
        p.r(x + 5, y + 10, 4, 1, "rust")
    hats(p, x, y, hat)


def hats(p, x, y, hat):
    if hat == "toque":
        p.r(x, y - 4, 14, 5, "white")
        p.r(x, y, 14, 1, "sand")
        p.e(x - 3, y - 13, 9, 9, "white")
        p.e(x + 3, y - 15, 9, 10, "white")
        p.e(x + 8, y - 13, 9, 9, "white")
        p.r(x, y - 7, 14, 4, "white")
        for ox in (3, 7, 11):
            p.r(x + ox, y - 8, 1, 6, "sand")
    elif hat == "cap":
        p.rows(x, y - 5, "iron", (2, 11), (0, 15), (-1, 17), (-1, 17))
        p.r(x + 2, y - 4, 6, 1, "steel")
        p.r(x - 3, y - 1, 13, 2, "ink")
        p.r(x - 3, y - 1, 11, 1, "slate")
    elif hat == "scarf":
        p.rows(x, y - 4, "cream", (3, 8), (1, 12), (0, 14), (-1, 16), (-1, 16))
        for i, ox in enumerate((2, 6, 10)):
            p.r(x + ox, y - 2 + i % 2, 2, 1, "red")
        p.rows(x + 14, y - 1, "cream", (0, 4), (1, 5), (0, 3))
    elif hat == "beret":
        p.rows(x, y - 5, "plum", (5, 2), (0, 13), (-3, 19), (-4, 20), (-2, 16))
        p.r(x - 1, y - 3, 6, 1, "pink")


UNIFORM = dict(claude=("rust", "rust_d"), openai=("teal", "teal_d"), google=("dusk", "navy"), xai=("mist", "slate"), other=("plum", "plum_d"))


def torso(p, x, y, k, co, legs=True):
    """Body under a head at (x, y): jacket 18 wide, cream apron, neckerchief (none when k is None)."""
    u, ud = UNIFORM[co]
    if legs:
        p.r(x + 1, y + 28, 5, 6, "iron")
        p.r(x + 8, y + 28, 5, 6, "iron")
        p.r(x, y + 33, 6, 3, "soot")
        p.r(x + 8, y + 33, 6, 3, "soot")
    p.r(x - 1, y + 13, 16, 16, u)
    p.r(x + 12, y + 14, 3, 15, ud)
    p.r(x + 2, y + 18, 10, 12, "cream")
    p.r(x + 10, y + 18, 2, 12, "sand")
    p.r(x + 4, y + 23, 6, 1, "sand")
    if k is None:
        return
    if k % 8:
        s = HEADS[k]["scarf"]
        p.rows(x, y + 13, s, (0, 14), (1, 12), (4, 6), (5, 4), (6, 2))
    else:
        p.r(x - 1, y + 13, 3, 3, HEADS[k]["scarf"])
        p.r(x + 12, y + 13, 3, 3, HEADS[k]["scarf"])


def arm(p, x0, y0, x1, y1, co, skin, far=False):
    p.ln(x0, y0, x1, y1, UNIFORM[co][1 if far else 0], 4)
    p.r(x1 - 1, y1 - 1, 4, 4, skin)

HX, HY, FX, FY = 24, 22, 31, 58  # in a 64 x 72 person pad: head top left, feet point


def person(k, hat, co, blink):
    p = Pad(64, 72)
    torso(p, HX, HY, k, co)
    head(p, HX, HY, k, hat, blink)
    return p.outlined()


def window(f):
    p = Pad(96, 62)
    p.r(2, 2, 92, 56, "brown")
    p.r(2, 2, 92, 2, "tan")
    sky = [("navy", 10), ("dusk", 10), ("plum", 8), ("brick", 7), ("orange", 7), ("amber", 4)]
    y = 6
    for i, (c, h) in enumerate(sky):
        p.r(6, y, 84, h, c)
        if i:
            for x in range(6, 90, 2):
                p.r(x, y - 1, 1, 1, c)
                p.r(x + 1, y - 3, 1, 1, c) if x % 4 == 2 else None
        y += h
    for i, (x, sy) in enumerate(((14, 10), (30, 14), (44, 9), (62, 12), (80, 9), (72, 20), (22, 21))):
        p.r(x, sy, 1, 1, "white" if (i + f // 2) % 4 else "sky")
    p.e(56, 34, 14, 14, "sun")
    p.rows(6, 44, "plum_d", *[(0, 84)] * 8)
    for x, w, h in ((8, 12, 10), (22, 9, 6), (33, 14, 13), (50, 8, 5), (74, 14, 9)):
        p.r(x, 44 - h, w, h, "plum_d")
        p.r(x + 3, 47 - h, 2, 2, "sun")
        p.r(x + w - 4, 51 - h, 2, 2, "amber")
    p.r(38, 36, 1, 3, "plum_d")
    p.r(46, 6, 4, 46, "brown")
    p.r(46, 6, 1, 46, "tan")
    p.r(6, 27, 84, 3, "brown")
    p.r(6, 27, 84, 1, "tan")
    p.r(0, 55, 96, 4, "tan")
    p.r(0, 58, 96, 2, "brown")
    for x, c in ((12, "grass"), (24, "leaf"), (78, "grass")):  # herbs on the sill
        p.r(x, 49, 9, 6, "rust")
        p.r(x, 49, 9, 1, "orange")
        for i in range(-1, 9, 2):
            p.r(x + i, 43 + (i * 3) % 4, 2, 6, c)
    return p.outlined()


def oven(f):
    p = Pad(112, 116)
    for y in range(8, 106, 6):  # brick chimney breast
        for x in range(-6, 104, 12):
            ox = x + (y // 6 % 2) * 6
            c = ("brick", "rust", "clay")[(ox * 7 + y * 3) % 3]
            x0, x1 = max(4, ox), min(106, ox + 11)
            p.r(x0, y, x1 - x0, 5, c)
        p.r(4, y + 5, 102, 1, "umber")
    p.r(2, 4, 106, 6, "tan")
    p.r(2, 8, 106, 2, "brown")
    p.d.pieslice((20, 26, 89, 104), 180, 360, fill=C["sand"])
    p.r(20, 64, 70, 26, "sand")
    p.d.pieslice((25, 32, 84, 104), 180, 360, fill=C["soot"])
    p.r(25, 66, 60, 24, "soot")
    for i in range(5):  # keystones
        a = math.pi * (i + 1) / 6
        p.ln(55 + int(29 * math.cos(a)), 66 - int(34 * math.sin(a)), 55 + int(34 * math.cos(a)), 66 - int(39 * math.sin(a)), "brown")
    p.d.pieslice((31, 46, 78, 112), 180, 360, fill=C["rust_d"])
    p.r(31, 78, 48, 10, "rust_d")
    for i, x in enumerate((36, 45, 55, 64, 71)):
        h = (18, 27, 33, 25, 15)[i] + ((f * 5 + i * 7) % 8) - 3
        for w, c, k in ((11, "red", 1), (8, "orange", .75), (5, "sun", .45)):
            hh = int(h * k)
            for j in range(hh):
                ww = max(1, int(w * (1 - (j / hh) ** 1.6)))
                p.r(x - ww // 2 + (1 if (j + f) % 9 < 2 else 0), 86 - j, ww, 1, c)
    p.r(33, 85, 44, 4, "bark")
    p.r(35, 85, 40, 1, "tan")
    p.r(18, 89, 74, 6, "steel")
    p.r(18, 89, 74, 1, "cream")
    p.r(18, 93, 74, 2, "iron")
    return p.outlined()


def rail(f):
    """Copper pans hanging on a rail."""
    p = Pad(100, 44)
    p.r(2, 6, 94, 2, "steel")
    p.r(2, 6, 94, 1, "cream")
    for i, (x, r) in enumerate(((8, 13), (27, 16), (49, 11), (66, 14), (84, 9))):
        sway = (0, 0, 1, 0, 0, 0, -1, 0)[(f + i * 3) % 8] if i in (1, 3) else 0
        p.r(x + r // 2 - 1, 7, 2, 10, "bark")
        p.e(x + sway, 16, r, r, "tan" if i % 2 else "orange")
        p.e(x + sway + 2, 18, r - 4, r - 4, "brown" if i % 2 else "rust")
        p.r(x + sway + 3, 18, 3, 1, "sun")
    return p.outlined()


def shelves():
    p = Pad(120, 104)
    p.r(2, 2, 114, 98, "bark")
    p.r(6, 6, 106, 92, "soot")
    for y in (30, 54, 78):
        p.r(4, y, 110, 4, "tan")
        p.r(4, y + 2, 110, 2, "brown")
    x = 9
    for i, (c, w, h) in enumerate((("red", 9, 14), ("gold", 9, 14), ("leaf", 9, 14), ("cream", 12, 18), ("orange", 9, 13), ("pale", 8, 17), ("plum", 9, 14), ("sand", 12, 19))):
        p.r(x, 30 - h, w, h, c)
        p.r(x, 30 - h, w, 3, "brown")
        p.r(x + 1, 30 - h + 4, 2, h - 6, "white")
        x += w + 4
    x = 9
    for i in range(3):  # bread, sacks
        p.e(x, 43, 20, 13, "tan")
        p.r(x, 50, 20, 4, "tan")
        for j in range(3):
            p.ln(x + 4 + j * 5, 45, x + 7 + j * 5, 49, "sand")
        x += 24
    p.r(84, 40, 12, 14, "sand")
    p.r(87, 37, 6, 3, "sand")
    p.r(87, 40, 6, 1, "rust")
    p.r(99, 42, 11, 12, "cream")
    p.r(102, 39, 5, 3, "cream")
    for i, c in enumerate(("leaf", "red", "orange")):  # vegetable crates
        x0 = 8 + i * 35
        for j in range(4):
            p.e(x0 + 1 + j * 7, 62 + j % 2, 9, 9, c)
            p.r(x0 + 3 + j * 7, 64 + j % 2, 2, 1, "white")
        p.r(x0, 68, 32, 10, "brown")
        p.r(x0, 68, 32, 1, "tan")
        p.r(x0, 73, 32, 1, "bark")
    for i in range(6):  # wine
        p.r(8 + i * 9, 84, 5, 14, "forest" if i % 2 else "plum_d")
        p.r(9 + i * 9, 81, 3, 4, "forest" if i % 2 else "plum_d")
        p.r(8 + i * 9, 89, 5, 4, "cream")
    p.e(66, 82, 20, 17, "steel")
    p.r(68, 84, 4, 2, "cream")
    p.r(92, 84, 17, 14, "rust")
    p.r(90, 82, 21, 3, "orange")
    return p.outlined()


def back_counter(w, sink=False):
    p = Pad(w, 40)
    p.r(1, 4, w - 2, 9, "sand")
    p.r(1, 4, w - 2, 1, "white")
    p.r(1, 12, w - 2, 2, "brown")
    p.r(1, 14, w - 2, 22, "bark")
    n = (w - 4) // 26
    for i in range(n):
        x = 4 + i * 26
        p.r(x, 16, 23, 17, "clay")
        p.r(x, 16, 23, 1, "tan")
        p.r(x + 3, 19, 17, 11, "bark")
        p.r(x + 10, 21, 3, 2, "gold")
    p.r(1, 35, w - 2, 2, "soot")
    if sink:
        p.r(30, 6, 34, 6, "steel")
        p.r(32, 7, 30, 4, "iron")
        p.r(46, 0, 2, 7, "cream")
        p.r(46, 0, 7, 2, "cream")
    return p.outlined()


def door():
    p = Pad(46, 100)
    p.r(2, 4, 42, 94, "tan")
    p.r(5, 7, 36, 91, "teal_d")
    p.r(7, 9, 32, 89, "teal")
    p.e(12, 16, 22, 22, "gold")
    p.e(14, 18, 18, 18, "sun")
    p.r(22, 18, 2, 18, "gold")
    p.r(11, 48, 24, 40, "teal_d")
    p.r(33, 58, 3, 6, "gold")
    return p.outlined()


def crate(kind):
    p = Pad(48, 42)
    if kind == "plant":
        for i, (dx, dy) in enumerate(((-14, -12), (-9, -20), (-3, -25), (4, -24), (10, -18), (15, -10), (-6, -14), (7, -13))):
            p.ln(24, 26, 24 + dx, 26 + dy + 2, "grass" if i % 2 else "forest", 3)
            p.r(23 + dx, 27 + dy, 3, 3, "leaf")
        p.r(14, 26, 20, 13, "rust")
        p.r(12, 24, 24, 4, "orange")
        return p.outlined()
    for i in range(5):
        p.e(5 + i * 7, 8 + (i * 5) % 4, 11, 11, "red" if i % 2 else "orange")
        p.r(8 + i * 7, 11 + (i * 5) % 4, 2, 2, "white")
        p.r(10 + i * 7, 7 + (i * 5) % 4, 2, 2, "grass")
    p.r(3, 17, 42, 20, "brown")
    for y in (17, 24, 31):
        p.r(3, y, 42, 5, "tan")
        p.r(3, y + 4, 42, 1, "brown")
    p.r(3, 17, 4, 20, "bark")
    p.r(41, 17, 4, 20, "bark")
    return p.outlined()


# ---------- what cooks do ----------
def steam(p, x, y, f, n=3):
    for i in range(n):
        o = (f + i * 3) % 8
        p.r(x + i * 4 + (1 if o % 4 < 2 else 0), y - o * 2, 2, 2, "white" if o < 5 else "sand")


def prop(action, f, skin, co):
    """Arms and prop at the table. The cook's feet point is (32, 54) in this pad."""
    p = Pad(64, 72)
    top = Pad(64, 72)  # no outline: steam, sparks
    L, R, Y = 21, 40, 40  # shoulders and 4 rows below the table's back edge
    if action == "chop":
        p.r(17, Y + 6, 30, 11, "sand")
        p.r(17, Y + 16, 30, 2, "brown")
        for i in range(4):
            p.r(19 + i * 3, Y + 10, 2, 4, "orange")
        p.r(31, Y + 10, 10, 4, "orange")
        p.r(41, Y + 9, 4, 5, "leaf")
        up = (0, 7, 9, 0, 0, 7, 9, 0)[f]
        arm(p, L, Y - 5, 27, Y + 8, co, skin)
        arm(p, R, Y - 5, 40, Y + 4 - up, co, skin, True)
        p.r(29, Y + 5 - up, 11, 5, "steel")
        p.r(29, Y + 5 - up, 11, 1, "white")
    elif action == "stove":
        p.r(14, Y + 4, 36, 16, "iron")
        p.r(14, Y + 4, 36, 1, "steel")
        for i in range(7):
            h = 3 + (f * 3 + i * 5) % 4
            p.r(20 + i * 3, Y + 14 - h, 2, h, "sun" if i % 2 else "orange")
        t = (0, -1, -3, -1, 0, 0, 0, 0)[f]
        p.r(20, Y + 5 + t, 22, 6, "soot")
        p.r(20, Y + 5 + t, 22, 1, "steel")
        for i, c in enumerate(("leaf", "red", "gold", "leaf")):
            p.r(23 + i * 4, Y + 3 + t - (4 if f in (2, 3) and i % 2 else 0), 3, 2, c)
        p.r(42, Y + 7 + t, 9, 2, "brown")
        arm(p, R, Y - 5, 46, Y + 5 + t, co, skin, True)
        arm(p, L, Y - 5, 18, Y + 4, co, skin)
        steam(top, 11, Y - 1, f)  # beside the face, never over it
    elif action == "read":
        p.r(16, Y + 2, 32, 15, "rust")
        p.r(18, Y + 1, 14, 14, "white")
        p.r(33, Y + 1, 13, 14, "cream")
        for i in range(4):
            p.r(20, Y + 4 + i * 3, 9 - i % 2 * 3, 1, "brown")
            p.r(35, Y + 4 + i * 3, 9 - (i + 1) % 2 * 3, 1, "brown")
        if f in (5, 6):
            p.d.polygon([(32, Y + 14), (32, Y + 1), (36 if f == 5 else 28, Y - 5), (37 if f == 5 else 27, Y + 9)], fill=C["sand"])
        arm(p, L, Y - 5, 16, Y + 8, co, skin)
        arm(p, R, Y - 5, 46, Y + 8, co, skin, True)
    elif action == "web":
        lift = (0, 1, 2, 2, 2, 2, 1, 0)[f]
        for i, c in enumerate(("leaf", "gold", "leaf")):
            p.e(17 + i * 9, Y + 1, 10, 10, c)
        p.r(14, Y + 7, 36, 12, "brown")
        p.r(14, Y + 7, 36, 4, "tan")
        p.r(14, Y + 13, 36, 4, "tan")
        arm(p, L, Y - 5, 26, Y + 1 - lift, co, skin)
        arm(p, R, Y - 5, 36, Y + 1 - lift, co, skin, True)
        p.e(27, Y - 5 - lift, 10, 10, "red")
        p.r(29, Y - 3 - lift, 2, 2, "white")
        p.r(31, Y - 7 - lift, 3, 3, "grass")
    elif action == "stir":
        p.r(18, Y + 3, 28, 15, "steel")
        p.r(18, Y + 3, 3, 15, "cream")
        p.r(42, Y + 3, 4, 15, "slate")
        p.r(16, Y + 7, 32, 2, "iron")
        p.e(18, Y, 28, 7, "amber")
        o = round(5 * math.sin(f * math.pi / 4))
        p.ln(33 + o, Y + 3, 40, Y - 12, "tan", 2)
        arm(p, R, Y - 5, 38, Y - 8, co, skin, True)
        arm(p, L, Y - 5, 17, Y + 4, co, skin)
        steam(top, 11, Y - 2, f)
    elif action == "idle":
        arm(p, L, Y - 5, 18, Y + 3, co, skin)
        d = 3 if f in (4, 5) else 0
        arm(p, R, Y - 5, 40, Y - 4 - d, co, skin, True)
        p.r(34, Y - 9 - d, 8, 8, "sky")
        p.r(34, Y - 9 - d, 8, 1, "white")
        p.r(16, Y + 8, 14, 5, "pale")
        p.r(18, Y + 6, 10, 3, "cream")
        steam(top, 41, Y - 12 - d, f, 1)
    elif action == "call":  # waving, order slip on the board
        p.r(15, Y + 4, 11, 14, "tan")
        p.r(16, Y + 5, 9, 12, "white")
        for i in range(4):
            p.r(18, Y + 7 + i * 2, 5, 1, "slate")
        arm(p, L, Y - 5, 19, Y + 3, co, skin)
        arm(p, R, Y - 5, 47, Y - (14 if f % 4 < 2 else 11), co, skin, True)
    elif action == "wait":  # one hand on a small bell
        hit = f in (0, 1, 4, 5)
        p.rows(35, Y + 4, "gold", (5, 4), (3, 8), (1, 12), (0, 14), (0, 14))
        p.r(38, Y + 5, 3, 1, "white")
        p.r(34, Y + 9, 16, 3, "bark")
        arm(p, L, Y - 5, 19, Y + 5, co, skin)
        arm(p, R, Y - 5, 42, Y + (1 if hit else -3), co, skin, True)
        if hit:
            p.ln(31, Y + 1, 33, Y + 3, "sun")
            p.ln(52, Y + 1, 50, Y + 3, "sun")
    elif action == "leave":  # finished plate held in both hands
        p.e(19, Y + 6, 26, 10, "white")
        p.e(25, Y + 2, 14, 10, "tan")
        p.r(28, Y + 3, 5, 2, "sun")
        p.r(35, Y + 7, 5, 3, "leaf")
        arm(p, L, Y - 5, 18, Y + 9, co, skin)
        arm(p, R, Y - 5, 44, Y + 9, co, skin, True)
    im = p.outlined()
    im.alpha_composite(top.im)
    return im


def bubble(kind, f):
    p = Pad(26, 24)
    b = 1 if f % 4 < 2 else 0
    c = "gold" if kind == "!" else "cream"
    p.r(4, 3 - b + 1, 16, 13, c)
    p.r(3, 5 - b, 18, 11, c)
    p.rows(6, 16 - b + 1, c, (0, 5), (0, 3), (0, 1))
    if kind == "!":
        p.r(11, 5 - b, 3, 6, "ink")
        p.r(11, 13 - b, 3, 2, "ink")
    else:
        for i in range(3):
            if (f // 2 + 3) % 4 >= i:  # all three dots on frame 0, the still picture
                p.r(6 + i * 5, 9 - b, 3, 3, "ink")
    return p.outlined()


def free(action, f, skin, co):
    """Arms and prop for a cook on open floor: only what changes against the bare body, so no ink line crosses the shoulder."""
    x, y = HX, HY
    bare, full, only = Pad(64, 72), Pad(64, 72), Pad(64, 72)
    torso(bare, x, y, None, co)
    torso(full, x, y, None, co)
    for p in (full, only):
        left, right = (x - 6, y + 23), (x + 18, y + 23)
        if action == "call":
            left, right = (x - 6, y + 22), (x + 20, y + (8 if f % 4 < 2 else 11))
            p.r(x - 11, y + 19, 9, 12, "tan")
            p.r(x - 10, y + 20, 7, 10, "white")
            for i in range(3):
                p.r(x - 9, y + 22 + i * 2, 5, 1, "slate")
        elif action == "leave":
            p.e(x - 4, y + 21, 22, 8, "white")
            p.e(x + 1, y + 16, 12, 9, "tan")
            p.r(x + 4, y + 17, 4, 2, "sun")
            p.r(x + 10, y + 21, 4, 3, "leaf")
        elif action == "wait":
            left, right = (x - 5, y + 24), (x + 20, y + (22 if f in (0, 1, 4, 5) else 18))
        elif action == "idle":
            d = 2 if f in (4, 5) else 0
            left, right = (x - 5, y + 24), (x + 13, y + 23 - d)
        elif action == "walk":
            swing = (1, 1, 0, 0, -1, -1, 0, 0)[f]
            left, right = (x - 4, y + 25 - swing), (x + 16, y + 25 + swing)
        arm(p, x - 1, y + 17, *left, co, skin)
        arm(p, x + 14, y + 17, *right, co, skin, True)
        if action == "idle":
            p.r(x + 5, y + 20 - d, 8, 8, "sky")
            p.r(x + 5, y + 20 - d, 8, 1, "white")
        if action in ("walk", "leave") and f % 4 < 2:  # one foot down while the body bobs up
            p.r(x if f < 4 else x + 8, y + 36, 6, 1, "soot")
    px, was = np.array(full.outlined()), np.array(bare.outlined())[..., 3] > 0
    px[was & (np.array(only.im)[..., 3] == 0)] = 0
    return Image.fromarray(px)


# ---------- shadows, portraits ----------
SLOT = 66


def shadow(w, h, flat=False):
    yy, xx = np.mgrid[0:h, 0:w]
    inside = ((xx + .5 - w / 2) / (w / 2)) ** 2 + ((yy + .5 - h / 2) / (h / 2)) ** 2 < 1
    if flat:  # straight middle, so it can repeat
        inside |= (xx >= 8) & (xx < w - 8)
    px = np.zeros((h, w, 4), np.uint8)
    px[inside & ((xx + yy) % 2 == 0)] = (*C["soot"], 255)
    return Image.fromarray(px)


def on_shadow(im, cx, cy, w, h, flat=False):
    out = Image.new("RGBA", im.size)
    out.paste(shadow(w, h, flat), (cx - w // 2, cy - h // 2))
    out.alpha_composite(im)
    return out


def portrait(k, co):
    p = Pad(48, 48)
    torso(p, 17, 14, k, co, False)
    head(p, 17, 14, k, "none", tight=True)
    im = p.outlined()
    x0, y0, x1, _ = im.getbbox()
    assert x0 >= 12 and y0 >= 11 and x1 <= 36, f"portrait {k} is cut off"
    bg = Image.new("RGBA", (24, 24), (*C["bark"], 255))
    bg.alpha_composite(im.crop((12, 11, 36, 35)))
    return bg


# ---------- one deep table per session: cooks on both sides ----------
# A row's origin is the far edge of its table (y) and the left edge of its first place (x). Places alternate far, near,
# far...: place i is on the near side when i is odd, in column i // 2. The table is (last taken place + 2) steps long.
STEP, DEEP, CAP = SLOT // 2, 70, 6
SIGN_W, SIGN_H = 76, 52
NEAR_PROP = (10, 14)  # a near prop's right edge and bottom edge, this far left of and above its cook's feet


def deep_table():
    """(name, picture, anchor x, anchor y) for the two ends and the middle, which repeats every STEP px."""
    h = DEEP + 18

    def boards(p, x, w):
        p.r(x, 1, w, DEEP, "tan")
        for i, (at, bw) in enumerate(((0, 8), (8, 9), (17, 8), (25, 8))):  # an even count of boards, so it repeats
            for j in range(DEEP // 6 + 1):
                bh = min(6, DEEP - j * 6)
                if bw and at < w and (i + j) % 2 == 0:
                    p.r(x + at, 1 + j * 6, min(bw, w - at), bh, "sand")
                if i == 0 and j * 6 + 5 < DEEP:
                    p.r(x + at, 1 + j * 6 + 5, min(bw, w - at), 1, "brown")
        p.r(x, 1, w, 1, "white")
        p.r(x, DEEP, w, 3, "brown")
        p.r(x, DEEP + 3, w, 7, "bark")
        p.r(x, DEEP + 8, w, 2, "soot")

    def shadow_rows(im, x0, x1):  # lines, not a checker: they join at any length
        px = np.array(im)
        for y in range(DEEP + 13, h, 2):
            hole = px[y, x0:x1, 3] == 0
            px[y, x0:x1][hole] = (*C["soot"], 255)
        return Image.fromarray(px)

    mid = Pad(STEP, h)
    boards(mid, 0, STEP)
    im = mid.im.copy()
    for y in (0, DEEP + 10):  # the ink line above and below; none at the sides, so the pieces join
        ImageDraw.Draw(im).line((0, y, STEP, y), fill=C["ink"])
    yield "deep/mid", shadow_rows(im, 0, STEP), 0, 1
    for side in ("left", "right"):
        p = Pad(CAP + 1, h)
        x = 1 if side == "left" else 0
        p.r(x + 1, DEEP + 8, 4, 9, "bark")
        p.r(x + 1, DEEP + 15, 4, 2, "soot")
        boards(p, x, CAP)
        end = x if side == "left" else x + CAP - 3
        p.r(end, 1, 3, DEEP + 7, "brown")
        p.r(end if side == "left" else end + 2, 1, 1, DEEP + 7, "tan" if side == "left" else "bark")
        yield f"deep/{side}", shadow_rows(p.outlined(), x, x + CAP), CAP + 1 if side == "left" else 0, 1


def cloth():
    """The head chef's place: a mat in the rug's colours on the far half, above where a near cook's prop stands."""
    w = SLOT - 14
    p = Pad(SLOT, 46)
    for i, c in enumerate(("gold", "plum", "plum", "rust", "plum_d")):
        p.r(7 + i, 1 + i, w - 2 * i, 42 - 2 * i, c)
    for x in range(9, 7 + w - 1, 4):
        p.r(x, 43, 2, 2, "sand")
    return p.outlined()


def deep_sign():
    """One board for any project: two lines of VT323 at most, written by the app (room.deep.sign)."""
    p = Pad(SIGN_W, SIGN_H)
    for x in (10, SIGN_W - 14):
        p.r(x, 34, 3, 16, "bark")
    p.r(1, 1, SIGN_W - 3, 35, "tan")
    p.r(3, 3, SIGN_W - 7, 31, "soot")
    im = p.outlined()
    under = Image.new("RGBA", im.size)
    under.paste(shadow(SIGN_W - 8, 7, flat=True), (4, SIGN_H - 7))
    under.alpha_composite(im)
    return under


def back_head(p, x, y, k, hat, blink=False):
    """head() seen from behind with the face turned left: one eye, the nose and whatever makes that head known."""
    h = HEADS[k]
    s, hair, dark = h["skin"], h["hair"], h["dark"]
    k %= 8
    p.r(x + 1, y, 12, 13, s)
    p.r(x, y + 1, 14, 11, s)
    p.r(x - 1, y + 7, 1, 2, s)  # nose
    p.r(x + 2, y + 12, 11, 1, SHADE[s])
    if k != 7:  # hair over the back of the head
        p.r(x + 1, y, 12, 3, hair)
        p.r(x + 6, y + 1, 8, 10, hair)
        p.r(x + 7, y + 11, 6, 1, hair)
        p.r(x + 12, y + 3, 1, 6, dark)
    else:
        p.r(x + 8, y + 2, 4, 1, "tan" if s == "skin3" else "white")
        p.r(x + 12, y + 2, 2, 9, SHADE[s])
    if k in (0, 2, 5, 7):  # ear
        p.r(x + 6, y + 5, 3, 5, SHADE[s])
        p.r(x + 7, y + 6, 1, 3, s)
    if blink:
        p.r(x + 2, y + 6, 2, 1, "ink")
    else:
        p.r(x + 2, y + 5, 2, 3, "ink")
        p.r(x + 2, y + 5, 1, 1, "white")
    p.r(x + 1, y + 10, 3, 1, "rust")
    if k == 0:  # big beard, out past the chin
        p.rows(x - 2, y + 9, hair, (0, 9), (0, 10), (0, 10), (1, 9), (1, 8), (2, 6), (3, 4), (4, 2))
        p.r(x, y + 10, 4, 1, "rust")
        p.r(x + 2, y + 14, 1, 2, dark)
        p.r(x + 5, y + 13, 1, 2, dark)
    if k == 1:  # the braid, down the middle of the back
        for i in range(7):
            p.r(x + 7 + i % 2, y + 9 + i * 3, 4, 3, hair if i % 2 else dark)
        p.r(x + 8, y + 30, 3, 2, "red")
    if k == 2:  # glasses
        p.r(x - 1, y + 3, 7, 7, h["frame"])
        p.r(x, y + 4, 5, 5, "pale")
        p.r(x + 2, y + (6 if blink else 5), 2, 1 if blink else 3, "ink")
        p.r(x + 6, y + 6, 2, 1, h["frame"])
    if k == 3:  # curls
        for ox, oy, d in ((4, -2, 8), (10, 0, 7), (12, 5, 7), (10, 9, 7), (5, 9, 6), (6, 3, 8)):
            p.e(x + ox, y + oy, d, d, hair)
            p.r(x + ox + 2, y + oy + 4, 2, 1, dark)
    if k == 4:  # two coiled buns: each ringed and tied, or they read as bumps
        for ox, oy, d in ((10, -5, 10), (7, 3, 11)):
            p.e(x + ox, y + oy, d, d, dark)
            p.e(x + ox + 1, y + oy + 1, d - 2, d - 2, hair)
            p.rows(x + ox + 3, y + oy + 3, dark, (0, 4), (3, 1), (1, 3), (1, 1))  # the coil
            p.r(x + ox + 2, y + oy + d - 1, d - 4, 2, h["scarf"])
    if k == 5:  # moustache
        p.rows(x - 3, y + 8, hair, (2, 5), (0, 9), (0, 4), (0, 2))
    if k == 6:  # square bob
        p.r(x + 5, y, 12, 14, hair)
        p.r(x, y, 7, 4, hair)
        p.r(x + 8, y + 12, 9, 2, dark)
    hats(p, x, y, hat)


def back_torso(p, x, y, co):
    """torso() from behind: apron strings tied in a bow."""
    u, ud = UNIFORM[co]
    p.r(x + 1, y + 28, 5, 6, "iron")
    p.r(x + 8, y + 28, 5, 6, "iron")
    p.r(x + 1, y + 33, 5, 3, "soot")
    p.r(x + 8, y + 33, 5, 3, "soot")
    p.r(x - 1, y + 13, 16, 16, u)
    p.r(x + 12, y + 14, 3, 15, ud)
    p.r(x + 6, y + 17, 1, 11, ud)
    p.r(x - 1, y + 22, 16, 2, "cream")
    p.r(x + 3, y + 21, 3, 4, "cream")
    p.r(x + 8, y + 21, 3, 4, "cream")
    p.r(x + 5, y + 24, 1, 4, "cream")
    p.r(x + 8, y + 24, 1, 5, "cream")
    p.r(x + 6, y + 22, 2, 2, "sand")


def near_torso(k, co):
    """A near-side cook's body and legs, without head or arms; the neckerchief's knot sits at the back."""
    p = Pad(64, 72)
    back_torso(p, HX, HY, co)
    scarf = HEADS[k]["scarf"]
    p.rows(HX, HY + 13, scarf, (0, 14), (2, 10), (4, 6), (5, 4))
    p.r(HX + 7, HY + 17, 2, 3, scarf)
    return p.outlined()


def near_head(k, hat, blink):
    """The turned head and hat, on their own: the same for every company, so the sheet holds each once."""
    p = Pad(64, 72)
    back_head(p, HX, HY, k, hat, blink)
    return p.outlined()


def near_props(action):
    """The eight frames of the far side's prop without its arms, and the pad point that goes on the near cook's feet."""
    global arm
    kept, arm = arm, lambda *a, **kw: None
    try:
        ims = [prop(action, f, "skin1", "claude") for f in FRAMES]
    finally:
        arm = kept
    for f, im in enumerate(ims):
        if action == "idle":  # the mug was in a raised hand: set it down
            mug = im.crop((0, 0, 64, 40))
            im.paste((0, 0, 0, 0), (0, 0, 64, 40))
            im.alpha_composite(mug, (0, 13))
        if action == "call":  # a short order slip: the bubble needs the room above it
            p = Pad(64, 72)
            p.r(17, 49, 15, 10, "tan")
            p.r(18, 50, 13, 8, "white")
            for i in range(3):
                p.r(20, 51 + i * 2, 9, 1, "slate")
            ims[f] = p.outlined()
    boxes = [im.getbbox() for im in ims]
    return ims, max(b[2] for b in boxes) + NEAR_PROP[0], max(b[3] for b in boxes) + NEAR_PROP[1]


def near_arms(action, f, skin, co, ax, ay):
    """The near cook's two arms: the left hand on the prop. (ax, ay) is near_props' anchor, so hands are placed on the prop."""
    Y = 40
    at = lambda px, py: (FX + px - ax, FY + py - ay)  # a point of the prop's pad, in the cook's pad
    hit = f in (0, 1, 4, 5)
    left = dict(
        chop=(40, Y + 7 - (0, 7, 9, 0, 0, 7, 9, 0)[f]),
        stove=(47, Y + 8 + (0, -1, -3, -1, 0, 0, 0, 0)[f]),
        read=(36, Y + 1) if f in (5, 6) else (43, Y + 10),
        web=(36, Y - (0, 1, 2, 3, 3, 2, 1, 0)[f]),
        stir=(38 + round(2 * math.sin(f * math.pi / 4)), Y - 9),
        idle=(41, Y + 8 - (3 if f in (4, 5) else 0)),
        call=(29, Y + 13),
        wait=(44, Y + (5 if hit else 1)),
    )[action]
    x, y = HX, HY
    right = (x + 20, y + (8 if f % 4 < 2 else 11)) if action == "call" else (x + 16, y + 25)
    bare, full, only = Pad(64, 72), Pad(64, 72), Pad(64, 72)
    back_torso(bare, x, y, co)
    back_torso(full, x, y, co)
    for p in (full, only):
        arm(p, x - 1, y + 17, *at(*left), co, skin)
        arm(p, x + 14, y + 17, *right, co, skin, True)
    px, was = np.array(full.outlined()), np.array(bare.outlined())[..., 3] > 0
    px[was & (np.array(only.im)[..., 3] == 0)] = 0
    return Image.fromarray(px)


def near_bubble(kind, f):
    """A smaller bubble that fits between a near cook's prop and the name tag above it."""
    p = Pad(18, 18)
    b = 1 if f % 4 < 2 else 0
    c = "gold" if kind == "!" else "cream"
    p.r(2, 2 - b, 13, 11, c)
    p.r(1, 3 - b, 15, 9, c)
    p.rows(9, 13 - b, c, (0, 4), (2, 2), (3, 1))
    if kind == "!":
        p.r(7, 3 - b, 3, 5, "ink")
        p.r(7, 9 - b, 3, 2, "ink")
    else:
        for i in range(3):
            if (f // 2 + 3) % 4 >= i:
                p.r(3 + i * 4, 6 - b, 3, 3, "ink")
    return p.outlined()


# ---------- the room, for the app to paint ----------
def hexes(*names):
    return ["#%02x%02x%02x" % C[n] for n in names]


ROOM = dict(
    minW=560, minH=370, wallH=108,
    bayer=[[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]],
    # brightness t -> clamp(t * gain + lift, 0, max) -> ramp colour, dithered; calm > 1 keeps flat areas wide
    floor=dict(tile=[28, 20], grout=hexes("umber")[0], wear=.006, litEdge=.1, darkEdge=-.12,
               light=dict(colors=hexes("bark", "clay", "floor_a", "floor_b", "tan"), gain=.72, lift=.04, calm=3.5, max=.9999),
               dark=dict(colors=hexes("umber", "bark", "clay", "floor_a"), gain=.66, lift=0, calm=3.5, max=.9999)),
    planks=dict(tile=28, seam=hexes("soot")[0], wear=.015, litEdge=.1,
                ramp=dict(colors=hexes("soot", "umber", "bark", "clay", "brown"), gain=.8, lift=0, calm=2.5, max=.9999)),
    tiles=dict(y=52, tile=[16, 8], grout=hexes("forest")[0], litEdge=.0496,
               ramp=dict(colors=hexes("umber", "teal_d", "teal", "leaf"), gain=.527, lift=.182, calm=2.5, max=.8)),
    trim=[[y, *hexes(c)] for y, c in ((0, "ink"), (1, "tan"), (2, "brown"), (3, "brown"), (4, "ink"), (49, "ink"), (50, "tan"), (51, "brown"))],
    # dx, dy: glow centre from the oven's or window's drawing point, or from a table's lamp point
    glow=dict(base=.2, oven=dict(dx=65, dy=91, rx=170, ry=130, power=.62), table=dict(dx=0, dy=12, rx=165, ry=120, power=.5),
              window=dict(dx=22, dy=47, rx=120, ry=80, power=.12), wallShade=dict(ry=14, power=.3)),
    # wall things: drawing point; `right` counts from the room's right edge
    wall=dict(oven=dict(x=5, y=5), window=dict(y=13), rail=dict(y=15), counter=dict(y=77), door=dict(right=170, y=13), shelves=dict(right=121, y=9)),
    bubbleDrop=14,  # px lower for a cook without a toque
    signText=dict(color=hexes("cream")[0]),
    # one deep table per session. (x, y): left edge of a row's first place, far edge of its table. Offsets are [dx, dy] from it.
    deep=dict(
        x=96, y=140, pitch=131,  # the first row's (x, y); the next row is `pitch` lower
        slot=SLOT, step=STEP, cap=CAP,  # places are `slot` apart on one side; the table grows `step` per place
        far=[33, 18], near=[66, 84],  # cook anchor of column 0; add column * slot
        cloth=[0, 0], sign=dict(at=[-88, 23], maxW=64, one=23),  # one: the writing's foot, from the sign's top
        tag=dict(far=25, near=78, width=64),  # top of the name tag, centred on the cook; most art px wide
        box=dict(chef=-34, far=-26, near=43, w=36),  # top of the click area; it ends where the tag starts
        bubbleDrop=18,  # far side only, on top of bubbleDrop for a cook without a toque
        top=-36, bottom=98, right=14,  # what Fit keeps of a row (sign to table end + right)
        glow=[0, 30],  # the lamp: dx from the table's middle, dy
    ),
    # px to move the cook's body down (not the arms) while at the table, per frame
    bob=dict(chop=[1, 1, 0, 0, 1, 1, 0, 0], stir=[1, 1, 0, 0, 1, 1, 0, 0]),
    # px to move body and arms together (not the shadow) while walking or leaving
    stepBob=[-1, -1, 0, 0, -1, -1, 0, 0],
)

# ---------- the sheet ----------
COMPANIES = tuple(UNIFORM)  # order of `Company` in src/shared/kitchen.ts
HATS = ("toque", "cap", "scarf", "beret", "none")
SKINS = range(4)
AT_WORK = ("chop", "stove", "read", "web", "call", "stir", "wait", "idle", "leave")
NEAR = tuple(a for a in AT_WORK if a != "leave")  # a leaving cook is on its way, seen from the front
STANDING = ("call", "leave")  # walking out, and the Bulletin cook
FACE_SKIN = [int(h["skin"][-1]) - 1 for h in HEADS]
SHEET_W = 2048


def draw_all():
    """Yields (name, picture, anchor x, anchor y); an anchor of None means the picture's own top left."""
    for co in COMPANIES:
        for hat in HATS:
            for k in range(16):
                for eyes in ("open", "blink"):
                    yield f"cook/{co}/{hat}/{k}/{eyes}", person(k, hat, co, eyes == "blink"), FX, FY
        for s in SKINS:
            for f in FRAMES:
                skin = f"skin{s + 1}"
                for a in AT_WORK:
                    yield f"do/{a}/{co}/{s}/{f}", prop(a, f, skin, co), 32, 54
                for a in STANDING:
                    yield f"stand/{a}/{co}/{s}/{f}", free(a, f, skin, co), FX, FY
                yield f"walk/{co}/{s}/{f}", free("walk", f, skin, co), FX, FY
    for f in FRAMES:
        # drawn at the cook's feet point, a bubble lands beside the head
        yield f"bubble/call/{f}", bubble("...", f), -14, 76
        yield f"bubble/wait/{f}", bubble("!", f), 34, 74
        yield f"oven/{f}", oven(f), None, None
        yield f"window/{f}", window(f), None, None
        yield f"rail/{f}", rail(f), None, None
    yield from deep_table()
    yield "deep/cloth", cloth(), 0, 1
    yield "deep/sign", deep_sign(), 0, 0
    for f in FRAMES:
        yield f"bubble/near-wait/{f}", near_bubble("!", f), 29, 41
        yield f"bubble/near-call/{f}", near_bubble("...", f), 29, 41
    for a in NEAR:
        ims, ax, ay = near_props(a)
        for f, im in enumerate(ims):
            yield f"near-prop/{a}/{f}", im, ax, ay
        for co in COMPANIES:
            for n in SKINS:
                for f in FRAMES:
                    yield f"near/{a}/{co}/{n}/{f}", near_arms(a, f, f"skin{n + 1}", co, ax, ay), FX, FY
    for k in range(16):
        for co in COMPANIES:
            yield f"near-torso/{co}/{k}", near_torso(k, co), FX, FY
        for hat in HATS:
            for eyes in ("open", "blink"):
                yield f"near-head/{hat}/{k}/{eyes}", near_head(k, hat, eyes == "blink"), FX, FY
    yield "shadow", shadow(34, 8), 17, 4
    yield "counter", back_counter(136), None, None
    yield "counter-sink", back_counter(136, True), 0, 3  # the tap stands above the counter's edge
    yield "door", door(), None, None
    yield "shelves", shelves(), None, None
    yield "crate", crate("veg"), 24, 37
    yield "plant", crate("plant"), 24, 39


def save_indexed(im, path):
    """Palette PNG: index 0 is clear, then the colours of C. Fails on any colour outside C or half-clear pixel."""
    px = np.array(im).astype(np.uint32)
    code = px[..., 0] << 16 | px[..., 1] << 8 | px[..., 2]
    alpha = px[..., 3]
    assert np.isin(alpha, (0, 255)).all(), f"{path.name}: half-clear pixels"
    keys = np.array([r << 16 | g << 8 | b for r, g, b in C.values()], np.uint32)
    order = np.argsort(keys)
    at = np.minimum(np.searchsorted(keys[order], code), len(keys) - 1)
    assert ((keys[order][at] == code) | (alpha == 0)).all(), f"{path.name}: colour outside the palette"
    out = Image.fromarray(np.where(alpha == 0, 0, order[at] + 1).astype(np.uint8), "P")
    out.putpalette([0, 0, 0] + [v for c in C.values() for v in c])
    out.save(path, transparency=0, optimize=True)


def build():
    sprites, pictures = {}, {}
    for name, im, ax, ay in draw_all():
        x0, y0, x1, y1 = im.getbbox()
        if name.startswith(("deep/",)):  # pieces keep their full size so they tile
            x0, y0, x1, y1 = 0, 0, *im.size
        cut = im.crop((x0, y0, x1, y1))
        key = (cut.size, cut.tobytes())
        pictures.setdefault(key, cut)
        assert name not in sprites, name
        sprites[name] = (key, 0 if ax is None else ax - x0, 0 if ay is None else ay - y0)
    boxes, x, y, row = {}, 0, 0, 0
    for key, im in sorted(pictures.items(), key=lambda p: (-p[1].height, -p[1].width)):
        if x + im.width > SHEET_W:
            x, y, row = 0, y + row, 0
        boxes[key] = (x, y, *im.size)
        x, row = x + im.width, max(row, im.height)
    sheet = Image.new("RGBA", (SHEET_W, y + row))
    for key, im in pictures.items():
        sheet.paste(im, boxes[key][:2])
    faces = Image.new("RGBA", (16 * 24, len(COMPANIES) * 24))
    for r, co in enumerate(COMPANIES):
        for k in range(16):
            faces.paste(portrait(k, co), (k * 24, r * 24))
    ASSETS.mkdir(parents=True, exist_ok=True)
    save_indexed(sheet, ASSETS / "kitchen.png")
    save_indexed(faces, ASSETS / "faces.png")
    data = dict(face_skin=FACE_SKIN, room=ROOM, sprites={n: dict(zip(("x", "y", "w", "h", "ox", "oy"), (*boxes[k], ox, oy))) for n, (k, ox, oy) in sprites.items()})
    (ASSETS / "kitchen.json").write_text(json.dumps(data, separators=(",", ":")) + "\n", newline="\n")
    return len(pictures)


def check():
    """Reads the files back and checks what the app relies on."""
    data = json.loads((ASSETS / "kitchen.json").read_text())
    sheet, faces = Image.open(ASSETS / "kitchen.png"), Image.open(ASSETS / "faces.png")
    want = {f"cook/{c}/{h}/{k}/{e}" for c in COMPANIES for h in HATS for k in range(16) for e in ("open", "blink")}
    for c in COMPANIES:
        for s in SKINS:
            for f in FRAMES:
                want |= {f"do/{a}/{c}/{s}/{f}" for a in AT_WORK} | {f"stand/{a}/{c}/{s}/{f}" for a in STANDING} | {f"walk/{c}/{s}/{f}"}
    want |= {f"{n}/{f}" for n in ("bubble/call", "bubble/wait", "oven", "window", "rail") for f in FRAMES}
    want |= {"counter", "counter-sink", "door", "shelves", "crate", "plant", "shadow"}
    want |= {f"near-head/{h}/{k}/{e}" for h in HATS for k in range(16) for e in ("open", "blink")}
    want |= {f"near-torso/{c}/{k}" for c in COMPANIES for k in range(16)}
    want |= {f"near/{a}/{c}/{s}/{f}" for a in NEAR for c in COMPANIES for s in SKINS for f in FRAMES}
    want |= {f"{n}/{f}" for n in [*(f"near-prop/{a}" for a in NEAR), "bubble/near-wait", "bubble/near-call"] for f in FRAMES}
    want |= {f"deep/{p}" for p in ("left", "mid", "right", "cloth", "sign")}
    assert set(data["sprites"]) == want, sorted(set(data["sprites"]) ^ want)[:5]
    for n, b in data["sprites"].items():
        assert b["w"] > 0 and b["h"] > 0 and 0 <= b["x"] <= sheet.width - b["w"] and 0 <= b["y"] <= sheet.height - b["h"], n
    assert len(data["face_skin"]) == 16 and set(data["face_skin"]) <= set(SKINS)
    assert faces.size == (384, 120)
    looks = {faces.crop((k * 24, r * 24, k * 24 + 24, r * 24 + 24)).tobytes() for k in range(16) for r in range(5)}
    assert len(looks) == 80, "two portraits are the same"
    size = sum((ASSETS / n).stat().st_size for n in ("kitchen.png", "faces.png"))
    assert size < 1_500_000, size
    return sheet.size, len(want)


if __name__ == "__main__":
    drawn = build()
    size, names = check()
    print(f"{names} names, {drawn} pictures, sheet {size[0]} x {size[1]}, all checks passed")
    for n in ("kitchen.png", "kitchen.json", "faces.png"):
        print(f"  {n}: {(ASSETS / n).stat().st_size / 1024:.0f} KB")
