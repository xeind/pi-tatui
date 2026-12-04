"""Show which line changed in each off-screen full redraw pi logged.

Reads pi-tui's debug log (PI_TUI_DEBUG_REDRAW=1) and write log (PI_TUI_WRITE_LOG). For each
"firstChanged < viewportTop (N < M)" entry it prints line N of that reprint, and the same line of
the frame drawn before it (the previous full reprint, patched by the rows written since).

Usage: python3 -I show_offscreen_changes.py DEBUG_LOG WRITE_LOG
"""

import re
import sys

CLEAR = "\x1b[2J\x1b[H\x1b[3J"
STYLE = re.compile(r"\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\]133;[A-C]\x07")


def plain(line: str) -> str:
    return STYLE.sub("", line).rstrip()


def main() -> None:
    debug_path, write_path = sys.argv[1], sys.argv[2]
    reasons = [line for line in open(debug_path, encoding="utf-8") if "fullRender:" in line]
    stream = open(write_path, "rb").read().decode("utf-8", "replace")
    # Each full reprint clears, then writes every line joined by \r\n until synchronized output ends.
    frames = []
    for chunk in stream.split(CLEAR)[1:]:
        body = chunk.split("\x1b[?2026l", 1)[0]
        frames.append(body.split("\r\n"))
    cleared = [r for r in reasons if "first render" not in r]
    for index, (reason, frame) in enumerate(zip(cleared, frames)):
        match = re.search(r"firstChanged < viewportTop \((\d+) < (\d+)\)", reason)
        if not match:
            print(f"#{index} {reason.strip().split('fullRender: ')[1]}")
            continue
        row = int(match.group(1))
        before = frames[index - 1][row] if index > 0 and row < len(frames[index - 1]) else "?"
        after = frame[row] if row < len(frame) else "?"
        same_text = plain(before) == plain(after)
        print(f"#{index} row {row} (screen top {match.group(2)}){' colour only' if same_text else ''}")
        print(f"   previous reprint: {plain(before)[:120]!r}")
        print(f"   this reprint:     {plain(after)[:120]!r}")
        print(f"   styled:           {after[:240]!r}")


main()
