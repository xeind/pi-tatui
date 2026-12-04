#!/bin/sh
# count_offscreen_redraws.sh — count pi's scrollback clears in regular mode during two real turns.
#
# In regular mode pi-tui can only patch lines on screen. When a line above the screen changes,
# it clears the scrollback (ESC[3J) and reprints everything ("firstChanged < viewportTop"), which
# makes the terminal's scroll bar jump. This starts pi in its own Rex window, sends two prompts
# whose replies are taller than the window, and counts the clears in pi's own write log.
#
# The reasons come from ~/.pi/agent/pi-tui-debug.log, which every pi started with
# PI_TUI_DEBUG_REDRAW=1 shares; the clear counts come from this run's write log alone.
#
# Usage: count_offscreen_redraws.sh [model] [mode]
#   model: default claude-bridge/claude-sonnet-5-5; mode: regular (default) or fullscreen
# Needs: rex, pi. Costs two short model turns.
set -eu

MODEL=${1:-claude-bridge/claude-sonnet-5-5}
MODE=${2:-regular}
LOG="$HOME/.pi/agent/pi-tui-debug.log"
WRITE_LOG=${TMPDIR:-/tmp}/pi-tui-write.log
HERE=$(cd "$(dirname "$0")" && pwd)
PROMPT='Run these as two separate bash calls, one after another: ls /; then sleep 2 && echo two. Then reply with the numbers 1 to 80, one per line, and nothing else.'
CLEAR=$(printf '\033\\[3J')

clears() { LC_ALL=C grep -o "$CLEAR" "$WRITE_LOG" | wc -l | tr -d ' '; }

rm -f "$LOG" "$WRITE_LOG"
BLOCK=$(rex run --focus=false --interactive -- env PI_TUI_DEBUG_REDRAW=1 PI_TUI_WRITE_LOG="$WRITE_LOG" pi --no-session --tui-mode "$MODE" --model "$MODEL")
sleep 10
echo "after start: $(clears) scrollback clears"
for turn in 1 2; do
  rex send -b "$BLOCK" "$PROMPT"
  sleep 1
  rex send-key -b "$BLOCK" Enter
  sleep 45
  echo "after turn $turn: $(clears) scrollback clears"
done
rex send -b "$BLOCK" '/quit'
sleep 1
rex send-key -b "$BLOCK" Enter
echo "--- full redraws by reason (shared log)"
sed -E 's/^\[[^]]*\] fullRender: //; s/ \(prev=.*//; s/\([0-9]+ < [0-9]+\)//; s/\([0-9]+ -> [0-9]+\)//' "$LOG" | sort | uniq -c
echo "--- what changed off screen"
python3 -I "$HERE/show_offscreen_changes.py" "$LOG" "$WRITE_LOG"
