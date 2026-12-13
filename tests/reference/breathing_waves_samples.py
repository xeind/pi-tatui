"""Breathing waves: each subagent role and each thinking depth breathes in its own way.

Every wave is one colour (the theme's dim to accent, by how high a cell reaches). Personality is
shape and tempo only. A wave is `draw(t, n)`: for each of `n` dot columns, the set of rows lit
(0 top, 3 bottom) at `t` seconds. Two dot columns make one braille cell.

Usage: python3 -I breathing_waves_samples.py [--check] [--phone]
Keys: w switches 74 / 40 columns, s slow motion x0.25, q quits.
"""

import math
import os
import re
import select
import shutil
import sys
import termios
import time
import tty
from dataclasses import dataclass
from typing import Callable

ACCENT = (133, 168, 218)
DIM = (144, 147, 152)
BORDER = (88, 88, 88)
TEXT = (220, 215, 186)
LEFT = [0x01, 0x02, 0x04, 0x40]
RIGHT = [0x08, 0x10, 0x20, 0x80]


def frac(x):
    return x - math.floor(x)


def near(x):
    return math.floor(x + 0.5)


def ease(x):
    return (1 - math.cos(math.pi * max(0.0, min(1.0, x)))) / 2


def blank(n):
    return [set() for _ in range(n)]


@dataclass
class Wave:
    name: str
    feeling: str
    motion: str
    period: float  # seconds of the main beat; the loop never exceeds 6 s
    hold: float  # seconds each cell holds a pose (0: the draw already holds its poses)
    draw: Callable[[float, int], list]


# Subagent roles ----------------------------------------------------------------------------------

def scout(t, n):
    """A dot skims left to right, one column every 0.3 s: touch (ring under it), shoot up, glide, dip."""
    pose = math.floor(t / 0.3)
    bird = pose % n
    cols = blank(n)
    cols[bird].add((2, 0, 0, 1)[pose % 4])
    touched = pose - pose % 4
    ring = pose % 4  # 0: under the bird, 1: one column out each side
    if ring < 2:
        for c in {touched % n - ring, touched % n + ring}:
            if 0 <= c < n:
                cols[c].add(3)
    return cols


def researcher(t, n):
    """Filled water rolls toward the shore on the right in sets of two, the second wave bigger.

    In one cell a filled column is only a level meter, so there the water's edge runs up and
    down the slope of the beach instead.
    """
    if n == 2:
        phase = t / 2.4
        size = 0.7 if math.floor(phase) % 2 == 0 else 1.0
        row = 3 - near(size * 2 * math.sin(math.pi * frac(phase) ** 0.6))
        return [{row}, {row - 1}]
    cols = blank(n)
    for c in range(n):
        phase = t / 2.4 - c * 0.1
        size = 0.7 if math.floor(phase) % 2 == 0 else 1.0
        surge = math.sin(math.pi * frac(phase) ** 0.6)
        height = min(4, near(1 + size * 2.8 * surge + 0.6 * c / (n - 1)))
        cols[c] = set(range(4 - height, 4))
    return cols


def reviewer(t, n):
    """A finger (a bar from the line down) steps one column at a time along a line, then the next line."""
    lines = (0, 1, 2) if n <= 2 else (0, 2)
    line_time = 1.4 if n <= 2 else 0.35 * n
    row = lines[math.floor(t / line_time) % len(lines)]
    x = int(frac(t / line_time) * n)
    cols = blank(n)
    for c in range(x):
        cols[c].add(row)
    cols[x] |= set(range(row, 4))
    return cols


def verifier(t, n):
    """Listen on the left, listen on the right, then one beat at the centre that settles in three steps."""
    u = frac(t / 2.4) * 2.4
    cols = blank(n)
    mid = n // 2
    if u < 1.5:
        spot = ([0] if n == 2 else [mid - 3, mid - 2]) if u < 0.75 else ([1] if n == 2 else [mid + 1, mid + 2])
        for c in spot:
            cols[c] |= {2, 3}
        return cols
    step = min(2, int((u - 1.5) / 0.3))
    centre = ({0, 1, 2, 3}, {1, 2, 3}, {2, 3})[step]
    side = ({1, 2, 3}, {2, 3}, {3})[step]
    for c in (mid - 1, mid):
        cols[c] |= centre
    for c in (mid - 2, mid + 1):
        if 0 <= c < n:
            cols[c] |= side
    return cols


def worker(t, n):
    """Bricks: each is laid a row above its place, then pressed down. A full course sinks a row; the bond alternates."""
    width, gap = (3, 1) if n > 2 else (1, 0)

    def course(k):
        shift = (k % 2) * ((width + gap) // 2)
        bricks, s = [], (shift - width - gap if shift else 0)
        while s < n:
            brick = [c for c in range(s, s + width) if 0 <= c < n]
            if brick:
                bricks.append(brick)
            s += width + gap
        return bricks

    courses = [course(0), course(1)]
    steps = [(k, b) for k in (0, 1) for b in range(len(courses[k]))]
    beat = 0.35
    s = int(frac(t / (len(steps) * 2 * beat)) * len(steps) * 2)
    k, b = steps[s // 2]
    cols = blank(n)
    for brick in courses[1 - k]:
        for c in brick:
            cols[c].add(3)
    for brick in courses[k][:b]:
        for c in brick:
            cols[c].add(2)
    for c in courses[k][b]:
        cols[c].add(2 if s % 2 else 1)
    return cols


def oracle(t, n):
    """A balance: two weights at the ends of a beam that tips one way, then the other, slowly.

    One rigid body, so every cell takes the same 0.3 s pose. In one cell the beam would only
    look like the wrench, so the two weights hang from cords there, one lowering as the other rises.
    """
    tilt = math.sin(2 * math.pi * math.floor(t / 0.3) * 0.3 / 5.2)
    if n == 2:
        return [set(range(0, 3 + near(-tilt * 0.8))), set(range(0, 3 + near(tilt * 0.8)))]
    cols = blank(n)
    for c in range(n):
        side = (2 * c - (n - 1)) / (n - 1)
        if c in (0, n - 1):
            top = near(1 + tilt * side)
            cols[c] |= {top, top + 1}
        else:
            cols[c].add(near(1.5 + tilt * side * 1.2))
    return cols


def adversary(t, n):
    """A moth circles a fixed lamp at an uneven speed, turns back, darts in, and never settles.

    One body, so every cell takes the same 0.28 s pose.
    """
    t = math.floor(t / 0.28) * 0.28
    lamp = [0] if n == 2 else [n // 2 - 1, n // 2]  # in one cell the lamp takes one column, so the moth has room
    cx = (n - 1) / 2
    angle = 2 * math.pi * t / 1.6 + 2.2 * math.sin(2 * math.pi * t / 2.7)
    reach = 1 - 0.5 * math.sin(2 * math.pi * t / 2.1) ** 8
    x = cx + max(1.2, n / 2 - 0.3) * reach * math.cos(angle)
    y = 1.5 + 1.6 * reach * math.sin(angle)
    cols = blank(n)
    for c in lamp:
        cols[c] |= {1, 2}
    mx, my = max(0, min(n - 1, near(x))), max(0, min(3, near(y)))
    if mx in lamp and my in (1, 2):
        my = 0 if y < 1.5 else 3  # it brushes the lamp's edge, never rests in it
    cols[mx].add(my)
    return cols


def delegate(t, n):
    """Footprints, low and high in turn, one column further every 0.45 s. Even, nothing else."""
    step = math.floor(t / 0.45)
    pattern = (3, None, 2, None)
    return [set() if pattern[(c - step) % 4] is None else {pattern[(c - step) % 4]} for c in range(n)]


def check_fixer(t, n):
    """A bar turns about its centre an eighth of a half turn (0.3 s), holds still to check (0.6 s), turns again."""
    k, u = math.floor(t / 0.9), frac(t / 0.9)
    angle = (2 * k + (1 if u < 1 / 3 else 2)) * math.pi / 8
    cx, cy = (n - 1) / 2, 1.5
    reach = 3 if n > 2 else 2
    across, along = math.sin(angle), math.cos(angle)
    cols = blank(n)
    for c in range(n):
        for r in range(4):
            dx, dy = c - cx, r - cy
            if abs(-dx * across + dy * along) <= 0.6 and abs(dx * along + dy * across) <= reach:
                cols[c].add(r)
    return cols


ROLES = [
    Wave("scout", "a swallow skimming a pond", "one dot, a column every 0.3 s: touch with a ring, shoot up, glide, dip", 1.2, 0, scout),
    Wave("researcher", "the tide coming in", "filled water rolls right in sets of two, the second bigger; steep front, long drawback", 2.4, 0.3, researcher),
    Wave("reviewer", "a finger moving down a page", "a bar steps one column per 0.35 s along a line, then drops a line; linear, no easing", 2.8, 0, reviewer),
    Wave("verifier", "a stethoscope on a chest", "listen left 0.75 s, listen right 0.75 s, beat at the centre settling over 0.9 s", 2.4, 0, verifier),
    Wave("worker", "a bricklayer", "lay a brick above its place, press it down, 0.35 s each; full courses sink, bond alternates", 3.5, 0, worker),
    Wave("oracle", "a pendulum in a quiet room", "a beam with a weight at each end tips on a sine, 5.2 s a swing", 5.2, 0, oracle),
    Wave("adversary", "a moth at a lamp", "a dot circles a fixed lamp; speed varies, it turns back and darts in; 1.6 s, 2.1 s, 2.7 s", 1.6, 0, adversary),
    Wave("delegate", "a courier walking", "footprints low, high, one column per 0.45 s; even, linear", 1.8, 0, delegate),
    Wave("check-fixer", "a mechanic with a wrench", "a bar turns 22.5 deg in 0.3 s, holds 0.6 s to check, turns again", 3.6, 0, check_fixer),
]
ROLE_OF = {"implementer": "worker", "second-guesser": "oracle"}


# Thinking depth -----------------------------------------------------------------------------------

def breath(u, inhale, hold, exhale):
    """0 to 1 over one breath at `u` (0 to 1): ease in, hold, ease out, rest."""
    if u < inhale:
        return ease(u / inhale)
    if u < inhale + hold:
        return 1.0
    return 1.0 - ease((u - inhale - hold) / exhale)


def thinking(period, shape, depth, wavelength, drift):
    """A line of swells across the strip whose depth rises and falls with the breath; it never goes flat."""
    def draw(t, n):
        b = breath(frac(t / period), *shape)
        amp = depth[0] + (depth[1] - depth[0]) * b
        cols = blank(n)
        for c in range(n):
            h = amp * (0.5 + 0.5 * math.sin(2 * math.pi * (c / wavelength - drift * t)))
            top = 3 - min(3, near(h))
            cols[c] = {top, min(3, top + 1)} if b > 0.5 and top < 2 else {top}
        return cols
    return draw


LEVELS = [
    Wave("low", "the quick breath before answering", "1.4 s: in 0.42 s, out 0.49 s, rest; short swells that drift", 1.4, 0.28,
         thinking(1.4, (0.3, 0.0, 0.35), (1.2, 2.2), 6, 0.35)),
    Wave("medium", "steady breathing while reading", "2.8 s, even in and out; mid swells, slow drift", 2.8, 0.3,
         thinking(2.8, (0.45, 0.0, 0.55), (1.4, 2.6), 10, 0.15)),
    Wave("high", "slow breathing over a hard puzzle", "4.4 s: in 1.3 s, hold 0.9 s, out 1.8 s; long swells", 4.4, 0.4,
         thinking(4.4, (0.3, 0.2, 0.4), (1.6, 3.0), 14, 0.06)),
    Wave("xhigh", "sleep breathing", "6.0 s: in 2.1 s, out 2.7 s, rest 1.2 s; one broad swell, almost still", 6.0, 0.5,
         thinking(6.0, (0.35, 0.0, 0.45), (1.6, 3.0), 20, 0.02)),
]


# Drawing ------------------------------------------------------------------------------------------

def columns_at(wave, t, cells):
    """The columns at `t`. With a hold, each cell samples time on its own 0.28-0.5 s grid, staggered across cells."""
    n = 2 * cells
    if not wave.hold:
        return wave.draw(t, n)
    cols = []
    for i in range(cells):
        lag = wave.hold * i / cells
        cols += wave.draw(math.floor((t + lag) / wave.hold) * wave.hold - lag, n)[2 * i:2 * i + 2]
    return cols


def offset(wave, place):
    """Parallel agents of one wave start a golden fraction of a period apart, so none move in lockstep."""
    return place * wave.period * 0.618


def frame_bits(cols):
    return sum(1 << (c * 4 + r) for c, rows in enumerate(cols) for r in rows)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def fg(color, text, bold=False):
    return f"\x1b[{'1;' if bold else ''}38;2;{color[0]};{color[1]};{color[2]}m{text}\x1b[0m"


def paint(cols):
    """Each cell from dim to accent by how high it reaches. Nothing else."""
    out = []
    for i in range(0, len(cols), 2):
        left, right = cols[i], cols[i + 1]
        bits = sum(LEFT[r] for r in left) | sum(RIGHT[r] for r in right)
        lit = left | right
        crest = (3 - min(lit)) / 3 if lit else 0.0
        out.append(fg(mix(DIM, ACCENT, 0.35 + 0.65 * crest), chr(0x2800 | bits)))
    return "".join(out)


def visible(text):
    return len(re.sub(r"\x1b\[[0-9;]*m", "", text))


def spread(left, right, width):
    return left + " " * max(1, width - visible(left) - visible(right)) + right


TREE = ["scout", "scout", "researcher", "reviewer", "verifier", "worker", "implementer",
        "oracle", "second-guesser", "adversary", "delegate", "check-fixer"]


def tree_agents():
    """(label, wave, place) for each tree row; place counts earlier agents with the same wave."""
    waves = {w.name: w for w in ROLES}
    seen, out = {}, []
    for label in TREE:
        wave = waves[ROLE_OF.get(label, label)]
        place = seen.get(wave.name, 0)
        seen[wave.name] = place + 1
        out.append((label, wave, place))
    return out


def screen(t, width, speed):
    narrow = width < 56
    cells = 1 if narrow else 4
    keys = "w s q" if narrow else "w width · s slow · q quit"
    lines = [spread(fg(TEXT, " Breathing waves", True) + fg(DIM, f"  {width} cols · ×{speed:g}"), fg(DIM, keys + " "), width), ""]
    agents = tree_agents()
    lines.append(f" {fg(ACCENT, '▾')} {fg(TEXT, 'subagents')}  {fg(DIM, f'{len(agents)} working · 1 quiet')}")
    for label, wave, place in agents:
        wave_text = paint(columns_at(wave, t + offset(wave, place), cells))
        left = f" {fg(BORDER, '├─')} {wave_text} {fg(TEXT, label)}"
        right = "" if narrow else fg(DIM, f"{wave.feeling}  {wave.period:.1f} s ")
        lines.append(spread(left, right, width))
    floor = fg(DIM, chr(0x2800 | LEFT[3] | RIGHT[3]) * cells)
    lines.append(spread(f" {fg(BORDER, '└─')} {floor} {fg(DIM, 'delegate')}", fg(DIM, "quiet 30 s: stalled "), width))
    lines += ["", f" {fg(TEXT, 'Thinking by depth', True)}"]
    strip = 8 if narrow else 10
    for level in LEVELS:
        left = f"   {paint(columns_at(level, t, strip))} {fg(DIM, 'Thinking')}  {fg(TEXT, level.name)}"
        right = fg(DIM, f"{level.period:.1f} s ") if narrow else fg(DIM, f"{level.feeling}  {level.period:.1f} s ")
        lines.append(spread(left, right, width))
    return lines


# Checks -------------------------------------------------------------------------------------------

MIN_DWELL = 0.25  # a cell holds each glyph at least this long, so it cycles at 2 Hz at most
STEP = 0.08  # distinctness sampling, seconds
WINDOW = 150  # frames compared: 12 s
SCALES = [0.8 * (1.25 / 0.8) ** (i / 8) for i in range(9)]  # tempo differences under 25% do not count
DISTINCT = 0.45  # least distance two roles may have; the first mapping's closest pair is 0.44 at 4 cells


def flat(cols):
    """Every column lights the same single row: the stalled floor, or a line like it."""
    return len(cols[0]) == 1 and all(c == cols[0] for c in cols)


def stream(wave, cells, step, count, start=0.0):
    return [frame_bits(columns_at(wave, start + i * step, cells)) for i in range(count)]


def pack(frames):
    return sum(f << (32 * i) for i, f in enumerate(frames))


def distance(a, b, cells, cache):
    """Least Jaccard distance between a's frames and b's, over b's phase and tempo (x0.8 to x1.25).

    Frames are the lit dots. Over 12 s at 80 ms, d = |dots in one wave only| / |dots in either|,
    summed over frames, minimised over every shift of b and nine tempo scales. 0 means b can be
    lined up to look exactly like a; 1 means they never share a dot.
    """
    base = pack(stream(a, cells, STEP, WINDOW))
    mask = (1 << (32 * WINDOW)) - 1
    best = 1.0
    for k in SCALES:
        key = (b.name, b.draw, cells, k)
        if key not in cache:
            cache[key] = pack(stream(b, cells, STEP * k, 2 * WINDOW))
        other = cache[key]
        for j in range(WINDOW):
            w = (other >> (32 * j)) & mask
            union = (base | w).bit_count()
            best = min(best, (base ^ w).bit_count() / union if union else 0.0)
    return best


def matrix(waves, cells):
    cache = {}
    d = {}
    for i, a in enumerate(waves):
        for b in waves[i + 1:]:
            d[a.name, b.name] = d[b.name, a.name] = min(distance(a, b, cells, cache), distance(b, a, cells, cache))
    return d


def old_roles():
    """Section 6 of apply_candidates_preview.py, the first rough mapping, for comparison."""
    def behind(c, ph, cols, gap):
        return (ph * 1.6 - c) % (cols + gap)

    def comet(c, ph, cols):
        d = behind(c, ph, cols, 1)
        return [0, 1, 2, 3] if d < 1 else [1, 2, 3] if d < 2 else [2, 3] if d < 3 else [3]

    def pulse(c, ph, cols):
        d = behind(c, ph, cols, 1)
        return [0, 1, 2] if d < 1 else [2, 3] if d < 2 else [2]

    def ribbon(c, ph, _):
        top = round((math.sin(ph - c * 0.75) + 1) / 2 * 2)
        return [top, top + 1]

    def swell(c, ph, _):
        return list(range(3 - round((math.sin(ph - c * 0.85) + 1) / 2 * 3), 4))

    def helix(c, ph, _):
        row = round((math.sin(ph - c * 0.9) + 1) / 2 * 3)
        return [row, 3 - row]

    def voice(c, ph, _):
        level = abs(math.sin(ph * 0.9 - c * 0.7))
        return [2] if level < 0.35 else [1, 2] if level < 0.7 else [0, 1, 2, 3]

    def make(rows, reverse, tempo):
        def draw(t, n):
            ph = t * 5 * tempo
            return [set(rows(n - 1 - c if reverse else c, ph, n)) for c in range(n)]
        return draw

    spec = [("scout", comet, False, 1.5), ("researcher", comet, True, 1.0), ("reviewer", ribbon, False, 0.6),
            ("verifier", pulse, False, 1.0), ("worker", swell, False, 1.0), ("oracle", helix, False, 0.45),
            ("adversary", voice, False, 1.4)]
    return [Wave(name, "", "", 1.0, 0, make(rows, rev, tempo)) for name, rows, rev, tempo in spec]


def print_matrix(title, waves, d):
    names = [w.name for w in waves]
    print(f"  {title}")
    print("  " + " " * 12 + "".join(f"{n[:6]:>7}" for n in names))
    for a in names:
        print(f"  {a:<12}" + "".join("      ·" if a == b else f"{d[a, b]:7.2f}" for b in names))


def check():
    failures = []
    agents = tree_agents()
    # 1. Width and colour, on the rendered screen.
    on_line = 0
    for width in (74, 40):
        for i in range(300):
            for line in screen(i * 0.04, width, 1):
                if visible(line) > width:
                    failures.append(f"{width} cols: a line is {visible(line)} wide: {line!r}")
                for r, g, b, text in re.findall(r"\x1b\[(?:1;)?38;2;(\d+);(\d+);(\d+)m([^\x1b]*)", line):
                    if not any(0x2800 <= ord(ch) <= 0x28FF for ch in text):
                        continue
                    rgb = (int(r), int(g), int(b))
                    span = [y - x for x, y in zip(DIM, ACCENT)]
                    u = sum((p - x) * s for p, x, s in zip(rgb, DIM, span)) / sum(s * s for s in span)
                    gap = math.dist(rgb, [x + s * u for x, s in zip(DIM, span)])
                    if not (-0.01 <= u <= 1.01 and gap <= 1.0):
                        failures.append(f"colour {rgb} is off the dim-to-accent line (t={u:.2f}, {gap:.1f} away)")
                    on_line += 1
    print(f"width: every line of 300 frames fits 74 and 40 columns")
    print(f"colour: {on_line} wave cells, each within 1.0 of the dim {DIM} to accent {ACCENT} line")

    # 2. Flat floor and dwell, per wave, at 10 ms over 12 s, for each place it takes.
    print(f"dwell: least time a cell holds a glyph (must be >= {MIN_DWELL} s, so no cell cycles faster than 2 Hz)")
    places = {}
    for _, wave, place in agents:
        places.setdefault(wave.name, set()).add(place)
    for wave, sizes in [(w, (4, 1)) for w in ROLES] + [(w, (10, 8)) for w in LEVELS]:
        report = []
        for cells in sizes:
            dwell = math.inf
            for place in sorted(places.get(wave.name, {0}) | {1}):
                last, changed = None, [None] * cells
                for i in range(1200):
                    t = i * 0.01 + offset(wave, place)
                    cols = columns_at(wave, t, cells)
                    if flat(cols):
                        failures.append(f"{wave.name} at {cells} cells is flat at {t:.2f} s")
                    glyphs = [frozenset(cols[2 * j]) | {4 + r for r in cols[2 * j + 1]} for j in range(cells)]
                    if last:
                        for j in range(cells):
                            if glyphs[j] != last[j]:
                                if changed[j] is not None:
                                    dwell = min(dwell, t - changed[j])
                                changed[j] = t
                    last = glyphs
            if dwell < MIN_DWELL - 1e-6:
                failures.append(f"{wave.name} at {cells} cells changes after {dwell:.2f} s")
            report.append(f"{cells} cells {dwell:.2f} s")
        if not 1.2 <= wave.period <= 6.0:
            failures.append(f"{wave.name} period {wave.period} s is outside 1.2-6 s")
        print(f"  {wave.name:<12} period {wave.period:.1f} s   " + "   ".join(report))
    print("flat: no frame of any wave lights one and the same row in every column")

    # 3. Distinctness.
    print()
    print("distinct: d(a, b) = least Jaccard distance of the dot frames over 12 s at 80 ms,")
    print("  after lining b up at every phase and at nine tempos from x0.8 to x1.25.")
    print(f"  0 = the same wave; 1 = never a shared dot. Every pair must reach {DISTINCT:.2f}.")
    for cells in (4, 1):
        d = matrix(ROLES, cells)
        print_matrix(f"roles at {cells} cell{'s' if cells > 1 else ''}", ROLES, d)
        pair = min(d, key=lambda p: d[p])
        print(f"  closest: {pair[0]} / {pair[1]} {d[pair]:.2f}")
        for (a, b), v in d.items():
            if a < b and v < DISTINCT:
                failures.append(f"{a} and {b} at {cells} cells are {v:.2f} apart (< {DISTINCT})")
        old = matrix(old_roles(), cells)
        pair = min(old, key=lambda p: old[p])
        print(f"  first mapping (apply_candidates_preview.py section 6), closest: {pair[0]} / {pair[1]} {old[pair]:.2f}")
    worker = ROLES[4]
    noise = distance(worker, Wave("worker 2", "", "", worker.period, worker.hold,
                                  lambda t, n: worker.draw(t + offset(worker, 1), n)), 4, {})
    print(f"  same wave at another place (worker / implementer): {noise:.2f}")
    d = matrix(LEVELS, 10)
    print_matrix("thinking at 10 cells", LEVELS, d)
    for (a, b), v in d.items():
        if a < b and v < DISTINCT:
            failures.append(f"thinking {a} and {b} are {v:.2f} apart (< {DISTINCT})")

    print()
    if failures:
        print(f"FAIL: {len(failures)} problems")
        for f in failures[:30]:
            print("  " + f)
        sys.exit(1)
    print("OK")


def main():
    if "--check" in sys.argv:
        check()
        return
    widths = [40, 74] if "--phone" in sys.argv else [74, 40]
    fd = sys.stdin.fileno()
    saved = termios.tcgetattr(fd)
    sys.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?7l")
    try:
        tty.setcbreak(fd)
        clock, speed, last = 0.0, 1.0, time.time()
        while True:
            now = time.time()
            clock += (now - last) * speed
            last = now
            width = min(widths[0], shutil.get_terminal_size().columns - 1)
            sys.stdout.write("\x1b[H" + "".join(line + "\x1b[K\n" for line in screen(clock, width, speed)) + "\x1b[J")
            sys.stdout.flush()
            ready, _, _ = select.select([fd], [], [], 0.04)
            if ready:
                key = os.read(fd, 8).decode(errors="ignore")
                if "q" in key:
                    break
                if "w" in key:
                    widths.reverse()
                if "s" in key:
                    speed = 0.25 if speed == 1 else 1.0
    except KeyboardInterrupt:
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, saved)
        sys.stdout.write("\x1b[?7h\x1b[?25h\x1b[?1049l")


if __name__ == "__main__":
    main()
