"""Draws the Bulletin's pixel art into src/renderer/assets/board: cork, oak frame pieces, paper, signs and pins.
Run: python tools/art/board.py   (needs Pillow and numpy, developer's machine only)
One picture pixel is one art pixel; the app enlarges all of them by the same whole number as the crew's."""
import random

import numpy as np
from PIL import Image

from kitchen import ASSETS, ROOM, C, Pad

OUT = ASSETS / "board"
BAYER = np.array(ROOM["bayer"]) / 16 + 1 / 32
CORK_W, CORK_H = 768, 512  # larger than the board at any window size, so it never visibly repeats
T = 10  # frame thickness
STRIP = 192


def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(C[a], C[b]))


def cork():
    rnd = random.Random(7)
    base = mix("tan", "floor_b", .55)
    tones = [base, mix("tan", "floor_b", .3), mix("floor_b", "floor_a", .15), mix("floor_a", "floor_b", .3), mix("tan", "sand", .15), mix("tan", "floor_b", .75)]
    im = Image.new("P", (CORK_W, CORK_H), 0)
    im.putpalette([v for c in tones for v in c])
    px = im.load()
    # broad, faint patches, dithered in as the kitchen's floor is; the coarse grid wraps so the tile has no seam
    cell = 64
    cols, lines = CORK_W // cell, CORK_H // cell
    grid = [[rnd.random() for _ in range(cols)] for _ in range(lines)]
    for y in range(CORK_H):
        for x in range(CORK_W):
            (i, fx), (j, fy) = divmod(x / cell, 1), divmod(y / cell, 1)
            i, j = int(i), int(j)
            a, b = grid[j], grid[(j + 1) % lines]
            v = (a[i] * (1 - fx) + a[(i + 1) % cols] * fx) * (1 - fy) + (b[i] * (1 - fx) + b[(i + 1) % cols] * fx) * fy
            if (v - .55) * 2.5 > BAYER[y % 4, x % 4]:
                px[x, y] = 5
    # granules: (tone, how often per 8 x 8 cell, shapes)
    big = ([(0, 0), (1, 0), (2, 0), (0, 1), (1, 1)], [(1, 0), (2, 0), (0, 1), (1, 1), (2, 1)], [(0, 0), (1, 0), (1, 1), (2, 1)], [(0, 0), (1, 0), (0, 1), (1, 1)])
    small = ([(0, 0), (1, 0)], [(0, 0), (0, 1)], [(0, 0), (1, 0), (1, 1)], [(0, 0)])
    for tone, often, shapes in ((1, .55, big), (2, .4, big), (1, .5, small), (2, .5, small), (3, .1, small), (4, .14, small)):
        for cy in range(0, CORK_H, 8):
            for cx in range(0, CORK_W, 8):
                if rnd.random() < often:
                    x, y = cx + rnd.randrange(8), cy + rnd.randrange(8)
                    for dx, dy in rnd.choice(shapes):
                        px[(x + dx) % CORK_W, (y + dy) % CORK_H] = tone
    im.save(OUT / "cork.png", optimize=True)


def plank(seed):
    """A length of frame, lit from above: outline, highlight, grain, shade, outline."""
    rnd = random.Random(seed)
    p = Pad(STRIP, T)
    for y, c in enumerate(("ink", "sand", "tan", "brown", "brown", "brown", "brown", "brown", "bark", "ink")):
        p.r(0, y, STRIP, 1, c)
    for y in (3, 4, 5, 6, 7):
        x = rnd.randrange(12)
        while x < STRIP - 14:
            n = rnd.randrange(4, 14)
            p.r(x, y, n, 1, "clay" if y > 3 else rnd.choice(("clay", "tan")))
            x += n + rnd.randrange(16, 44)
    return p.im


def post():
    """The corner post with a brass peg: one art pixel wider than the planks, so their lines stop at it."""
    p = Pad(T + 2, T + 2)
    p.r(0, 0, 12, 12, "ink")
    p.r(1, 1, 10, 10, "brown")
    p.r(1, 1, 10, 1, "sand")
    p.r(1, 1, 1, 10, "sand")
    p.r(2, 2, 8, 1, "tan")
    p.r(2, 2, 1, 8, "tan")
    p.r(2, 10, 9, 1, "bark")
    p.r(10, 2, 1, 9, "bark")
    p.r(5, 5, 2, 2, "gold")
    p.r(5, 5, 1, 1, "white")
    p.r(6, 7, 2, 1, "umber")
    p.r(7, 6, 1, 1, "umber")
    return p.im


def frame():
    for name, im in dict(top=plank(1), bottom=plank(3), left=plank(2).transpose(Image.TRANSPOSE),  # transposed, so the light stays upper left
                         right=plank(4).transpose(Image.TRANSPOSE), post=post()).items():
        im.save(OUT / f"frame-{name}.png", optimize=True)


def slab(rows, name):
    """A nine-slice box with stepped corners and a hard shadow. Slices: 3 top and left, 5 bottom and right."""
    w = h = 9  # outline box; the middle row and column stretch
    im = Image.new("RGBA", (w + 2, h + 2))
    outline = {(x, y) for x in range(w) for y in range(h) if min(x, w - 1 - x) + min(y, h - 1 - y) >= 1}
    for x, y in outline:
        im.putpixel((x + 2, y + 2), (20, 12, 8, 115))
    for x, y in outline:
        edge = any((x + dx, y + dy) not in outline for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
        im.putpixel((x, y), (*C[rows(x, y, edge)], 255))
    im.save(OUT / f"{name}.png", optimize=True)


def paper():
    slab(lambda x, y, edge: "clay" if edge else "white" if y == 1 or x == 1 else "sand" if y == 7 or x == 7 else "cream", "paper")


def sign(fill, rim, name):
    slab(lambda x, y, edge: "ink" if edge else rim if x in (1, 7) or y in (1, 7) else fill, name)


def pins():
    for name, (mid, light, dark) in dict(gold=("gold", "white", "brown"), red=("red", "pink", "rust_d"), quiet=("mist", "white", "slate")).items():
        p = Pad(7, 7)
        p.rows(0, 0, mid, (2, 3), (1, 5), (0, 7), (0, 7), (0, 7), (1, 5), (2, 3))
        p.rows(1, 4, dark, (4, 1), (1, 4), (2, 1))
        p.r(2, 1, 2, 1, light)
        p.r(1, 2, 1, 2, light)
        head = p.outlined()  # 9 x 9
        im = Image.new("RGBA", (11, 11))
        im.paste((20, 12, 8, 115), (2, 2), head)
        im.alpha_composite(head)
        im.save(OUT / f"pin-{name}.png", optimize=True)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    cork()
    frame()
    paper()
    sign("soot", "tan", "sign")
    sign("gold", "sun", "sign-gold")
    pins()
