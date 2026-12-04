#!/bin/sh
# record_running_row.sh — capture tool rows many times a second, to see what moves.
#
# Starts pi in its own Rex window, sends PROMPT, then captures the screen every ~120 ms for
# SECONDS. Prints each distinct version of the rows that mention MARKER, with the capture
# number where it first appeared; a run of spaces prints as [N], so a one-column shift shows.
# With HTML=1 it also keeps every capture as HTML in $OUT_DIR, where text drawn in the
# background colour can be found.
#
# Usage: record_running_row.sh PROMPT MARKER [SECONDS]
# Needs: rex, pi. Costs one short model turn.
set -eu

PROMPT=$1
MARKER=$2
SECONDS_TO_RECORD=${3:-22}
MODEL=claude-bridge/claude-sonnet-5-5
OUT_DIR=${TMPDIR:-/tmp}/running-row
OUT=$OUT_DIR/frames.txt

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
BLOCK=$(rex run --focus=false --interactive -- pi --no-session --model "$MODEL")
sleep 9
rex send -b "$BLOCK" "$PROMPT"
sleep 1
rex send-key -b "$BLOCK" Enter
end=$(( $(date +%s) + SECONDS_TO_RECORD ))
n=0
while [ "$(date +%s)" -lt "$end" ]; do
  n=$((n + 1))
  rex capture -b "$BLOCK" --trim 2>/dev/null | grep -F "$MARKER" | grep -v '▌' | sed "s/^/$n	/" >> "$OUT" || true
  if [ "${HTML:-0}" = 1 ]; then rex capture -b "$BLOCK" --format html > "$OUT_DIR/$n.html" 2>/dev/null || true; fi
  sleep 0.12
done
rex send -b "$BLOCK" '/quit'
sleep 1
rex send-key -b "$BLOCK" Enter
python3 -I -c '
import re, sys
seen = set()
for line in open(sys.argv[1], encoding="utf-8"):
    n, _, row = line.rstrip("\n").partition("\t")
    row = row.rstrip()
    if row in seen: continue
    seen.add(row)
    print(n.rjust(4) + ": " + re.sub(r" {2,}", lambda m: "[" + str(len(m.group())) + "]", row))
' "$OUT"
echo "($n captures)"
