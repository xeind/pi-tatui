#!/bin/zsh
# Count how many different lines fuzz_rows_host.ts draws for one running command row over 2 s: a
# host whose rows animate draws many; one whose rows never redraw draws the same line every frame.
# Usage, from this folder: zsh count_host_frames.sh
set -euo pipefail
out=$(mktemp)
(sleep 0.5; printf 'a'; sleep 2; printf '\003') | gtimeout 10 script -q "$out" node --import ./register.mjs fuzz_rows_host.ts > /dev/null || true
uv run --quiet python3 -I - "$out" <<'EOF'
import re, sys
data = open(sys.argv[1], "rb").read().decode("utf-8", "replace")
# The shimmer colours each character, so the text is matched with its colour codes taken out.
rows = [line for frame in data.split("\x1b[H\x1b[2J") for line in frame.split("\r\n") if "gh pr checks" in re.sub(r"\x1b\[[0-9;]*m", "", line)]
print(f"{len(rows)} frames drew the running row, {len(set(rows))} different lines")
EOF
rm -f "$out"
