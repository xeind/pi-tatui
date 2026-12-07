"""Render tmux captures with style codes (capture-pane -p -e) into one animated GIF.

Each file in the frames folder is one screen; its modification time sets how long it shows.
Identical neighbouring frames merge. Text is drawn in Menlo; braille cells are drawn as dots, since
Menlo has no braille, so pi's waves look as they do in a terminal.

Usage: python3 -I render_terminal_frames.py <frames-folder> <columns> <out.gif>
"""

import os
import re
import sys

from PIL import Image, ImageDraw, ImageFont

FONT_PATH = "/System/Library/Fonts/Menlo.ttc"
FONT_SIZE = 15
BACKGROUND = (24, 24, 32)
FOREGROUND = (212, 212, 212)
BASIC = [
    (0, 0, 0), (205, 49, 49), (13, 188, 121), (229, 229, 16), (36, 114, 200), (188, 63, 188), (17, 168, 205), (229, 229, 229),
    (102, 102, 102), (241, 76, 76), (35, 209, 139), (245, 245, 67), (59, 142, 234), (214, 112, 214), (41, 184, 219), (255, 255, 255),
]
SGR = re.compile(r"\x1b\[([0-9;:]*)m")
LAST_FRAME_MS = 2500


def palette(index):
    if index < 16:
        return BASIC[index]
    if index < 232:
        index -= 16
        steps = [0, 95, 135, 175, 215, 255]
        return (steps[index // 36], steps[(index // 6) % 6], steps[index % 6])
    level = 8 + (index - 232) * 10
    return (level, level, level)


def apply_sgr(params, style):
    codes = [int(code) if code else 0 for code in re.split("[;:]", params)] if params else [0]
    i = 0
    while i < len(codes):
        code = codes[i]
        if code == 0:
            style.update(fg=None, bg=None, bold=False, dim=False, underline=False, inverse=False)
        elif code == 1:
            style["bold"] = True
        elif code == 2:
            style["dim"] = True
        elif code == 22:
            style["bold"] = style["dim"] = False
        elif code == 4:
            style["underline"] = True
        elif code == 24:
            style["underline"] = False
        elif code == 7:
            style["inverse"] = True
        elif code == 27:
            style["inverse"] = False
        elif 30 <= code <= 37 or 90 <= code <= 97:
            style["fg"] = BASIC[code - 30 if code < 90 else code - 82]
        elif 40 <= code <= 47 or 100 <= code <= 107:
            style["bg"] = BASIC[code - 40 if code < 100 else code - 92]
        elif code == 39:
            style["fg"] = None
        elif code == 49:
            style["bg"] = None
        elif code in (38, 48) and i + 1 < len(codes):
            key = "fg" if code == 38 else "bg"
            if codes[i + 1] == 5 and i + 2 < len(codes):
                style[key] = palette(codes[i + 2])
                i += 2
            elif codes[i + 1] == 2 and i + 4 < len(codes):
                style[key] = tuple(codes[i + 2 : i + 5])
                i += 4
        i += 1


def parse(text, columns):
    """The screen as rows of (char, style) cells."""
    rows = []
    for line in text.rstrip("\n").split("\n"):
        style = dict(fg=None, bg=None, bold=False, dim=False, underline=False, inverse=False)
        cells = []
        at = 0
        for match in SGR.finditer(line):
            cells += [(char, dict(style)) for char in line[at : match.start()]]
            apply_sgr(match.group(1), style)
            at = match.end()
        cells += [(char, dict(style)) for char in line[at:]]
        rows.append(cells[:columns])
    return rows


def draw_braille(draw, x, y, width, height, char, color):
    bits = ord(char) - 0x2800
    order = [(0, 0), (0, 1), (0, 2), (1, 0), (1, 1), (1, 2), (0, 3), (1, 3)]
    radius = max(1.2, width * 0.16)
    for bit, (column, row) in enumerate(order):
        if bits & (1 << bit):
            cx = x + width * (0.3 + 0.4 * column)
            cy = y + height * (0.14 + 0.24 * row)
            draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=color)


def render(rows, columns, height_rows, font, bold_font, cell_w, cell_h):
    image = Image.new("RGB", (columns * cell_w + 16, height_rows * cell_h + 16), BACKGROUND)
    draw = ImageDraw.Draw(image)
    for y, cells in enumerate(rows[:height_rows]):
        for x, (char, style) in enumerate(cells):
            fg = style["fg"] or FOREGROUND
            bg = style["bg"]
            if style["inverse"]:
                fg, bg = bg or BACKGROUND, fg
            if style["dim"]:
                fg = tuple((channel + back) // 2 for channel, back in zip(fg, BACKGROUND))
            left, top = 8 + x * cell_w, 8 + y * cell_h
            if bg:
                draw.rectangle((left, top, left + cell_w - 1, top + cell_h - 1), fill=bg)
            if char == " ":
                continue
            if 0x2800 <= ord(char) <= 0x28FF:
                draw_braille(draw, left, top, cell_w, cell_h, char, fg)
            else:
                draw.text((left, top), char, font=bold_font if style["bold"] else font, fill=fg)
            if style["underline"]:
                draw.line((left, top + cell_h - 2, left + cell_w - 1, top + cell_h - 2), fill=fg)
    return image


def main():
    folder, columns, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    font = ImageFont.truetype(FONT_PATH, FONT_SIZE, index=0)
    bold_font = ImageFont.truetype(FONT_PATH, FONT_SIZE, index=1)
    cell_w = round(font.getlength("M"))
    cell_h = round(FONT_SIZE * 1.25)
    names = sorted(name for name in os.listdir(folder) if name.endswith(".ans"))
    times = [os.stat(os.path.join(folder, name)).st_mtime_ns / 1e6 for name in names]
    texts = [open(os.path.join(folder, name), encoding="utf-8").read() for name in names]
    height_rows = max(len(text.rstrip("\n").split("\n")) for text in texts)

    frames, durations = [], []
    for index, text in enumerate(texts):
        duration = times[index + 1] - times[index] if index + 1 < len(texts) else LAST_FRAME_MS
        if index > 0 and text == texts[index - 1]:
            durations[-1] += duration
            continue
        frames.append(render(parse(text, columns), columns, height_rows, font, bold_font, cell_w, cell_h))
        durations.append(duration)
    durations = [max(20, round(duration / 10) * 10) for duration in durations]
    durations[-1] = max(durations[-1], LAST_FRAME_MS)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True, disposal=1)
    print(f"{out}: {len(frames)} frames, {sum(durations) / 1000:.1f} s, {os.path.getsize(out) // 1024} KB")


main()
