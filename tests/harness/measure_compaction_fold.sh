#!/bin/sh
# measure_compaction_fold.sh — run one real /compact in a regular-mode pi and count full redraws.
#
# Starts pi in its own Rex window with PI_TUI_DEBUG_REDRAW=1, fills about 48k tokens of history
# (three source files read with cat; pi keeps the newest ~20k, so a smaller history cannot be
# compacted), runs /compact, and captures the screen every ~50 ms while the compaction line lands.
# Prints every full redraw pi logged after /compact, with its reason, and each distinct version
# of the compaction lines. Measured on 2026-12-05: no full redraw; the line folded in three captures.
#
# Usage: measure_compaction_fold.sh   Needs: rex, pi. Costs one turn and one summary.
LOG="$HOME/.pi/agent/pi-tui-debug.log"
OUT=${TMPDIR:-/tmp}/compaction-fold
P=$HOME/.agents/pi/packages/pi-display/compact-tool-rows
rm -rf "$OUT" && mkdir -p "$OUT"
rm -f "$LOG"

BLOCK=$(rex run --focus=false --interactive -- env PI_TUI_DEBUG_REDRAW=1 pi --no-session --tui-mode regular --model claude-bridge/claude-sonnet-5-5)
sleep 12
rex send -b "$BLOCK" "Run three bash calls one after another: cat $P/index.ts; cat $P/drawing.ts; cat $P/subagent-tree.ts. Then reply ok."
sleep 1
rex send-key -b "$BLOCK" Enter
sleep 45
before=$(wc -l < "$LOG" | tr -d ' ')
rex send -b "$BLOCK" "/compact"
sleep 1
rex send-key -b "$BLOCK" Enter
end=$(( $(date +%s) + 45 ))
n=0
: > "$OUT/frames.txt"
while [ "$(date +%s)" -lt "$end" ]; do
  n=$((n + 1))
  rex capture -b "$BLOCK" --trim 2>/dev/null | grep -E '✓ (compacted|[0-9]+k →)|Compaction' | sed "s/^/$n	/" >> "$OUT/frames.txt"
  sleep 0.05
done
rex send -b "$BLOCK" '/quit'
sleep 1
rex send-key -b "$BLOCK" Enter
echo "--- full redraws after /compact"
tail -n +"$((before + 1))" "$LOG" | sed -E 's/^\[[^]]*\] fullRender: //'
echo "--- distinct compaction lines ($n captures)"
awk -F '\t' '!seen[$2]++ { print $1 ": " $2 }' "$OUT/frames.txt"
