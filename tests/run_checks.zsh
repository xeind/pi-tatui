#!/bin/zsh
# pi-tatui's checks: the unit tests, the typecheck, and the harnesses that drive its real views
# against the newest pi under ~/.pi/agent/install/releases (or PI_TATUI_PI_RELEASE; see
# tests/harness/pi-release.mjs). Needs `npm install` first. Checks run CHECK_WORKERS at a time
# (4 unless set), then those whose frame-cost limit a busy machine can break run alone. After the
# unit tests, every check runs: a passed one prints its last line, then each failed one all its
# output.
# Usage, from the repository root: npm test
set -euo pipefail
cd "${0:A:h}/.."
workers=${CHECK_WORKERS:-4}
logs=$(mktemp -d "${TMPDIR:-/tmp}/pi-tatui-checks.XXXXXX")
trap 'rm -rf "$logs"' EXIT

harnesses=(
  measure_sweep.ts
  simulate_clicks.ts
  simulate_tree_sessions.ts
  simulate_palette_theme.ts
  simulate_code_panel.ts
  check_code_panel_system.ts
  check_quote_edge.ts
  check_expand_toggle_rows.ts
  check_repeated_failure_count.ts
  check_row_widths.ts
  "check_row_widths.ts sweep"
  check_open_group_codes.ts
  check_render_wrapping.ts
  check_compaction_click.ts
  check_breathing_waves.ts
  check_git_dots.ts
  check_control_codes.ts
  check_finished_tree_cache.ts
  check_finish_lines.ts
  check_scrollbar_cell.ts
  check_scrollbar_tool_rows.ts
  check_scrollbar_map.ts
  "check_word_tags.ts patch-off"
  check_subagent_board.ts
  check_hover_bg.ts
  check_thinking_action.ts
  check_call_key_names.ts
  check_running_text_change.ts
  check_phase_text.ts
  check_colour_fades.ts
  check_fade_terminal_colours.ts
  check_title_state.ts
  check_live_tail.ts
  check_timer_counts.ts
  check_wave_colours.ts
  check_box_exit_status.ts
  check_panel_note.ts
  check_printed_file_colours.ts
  check_overflow_notice.ts
  check_rare_markers.ts
  check_plan_rows.ts
  check_patch_guards.ts
  check_status_registry.ts
  check_thinking_hook.ts
  check_settings_picker.ts
  check_presets_status.ts
  check_themes.ts
  check_plugins.ts
  check_setup_wizard.ts
  check_first_run_hint.ts
  "check_subagent_board.ts plugin-off"
  "check_finish_lines.ts plugin-off"
  check_settings_schema.ts
  check_color_overrides.ts
  check_tool_row_override.ts
  check_motion.ts
  check_pi_release.ts
  check_failure_arrival.ts
  check_stagger_settle.ts
  check_line_count_ease.ts
  check_turn_summary.ts
  check_user_bash_rows.ts
  check_confirm_keys.ts
  check_git_tip_ink.ts
  check_chat_animations.ts
  check_chat_animation_tool.ts
  check_stage_compositor.ts
  check_screen_layer.ts
  check_toasts.ts
  "check_toasts.ts plugins"
  check_motion_hold.ts
  check_copy_under_layers.ts
  check_dashboard_select.ts
  check_compact_replay.ts
  check_draw_sdk.ts
  check_tui_widget.ts
  check_external_import.ts
)
frame_cost_harnesses=(
  check_word_tags.ts
  check_matrix_loaders.ts
  check_confetti.ts
  check_screen_fx.ts
  check_dashboard.ts
  check_session_dashboard.ts
)
in_harness="cd tests/harness && node --import ./register.mjs "
checks=(
  "node_modules/.bin/tsc -p tsconfig.json"
  "node_modules/.bin/tsc -p tui-bridge/tsconfig.json"
  "cd tui-bridge && node --import ./tests/harness/register.mjs tests/print_meters.ts"
  $in_harness$^harnesses
)
frame_cost_checks=($in_harness$^frame_cost_harnesses)

log_of() { print -r -- "$logs/${1//[^A-Za-z0-9._-]/_}" }
run_at_once() {
  local count=$1
  shift
  local check
  for check in "$@"; do print -rN -- "$check" "$(log_of $check)"; done |
    xargs -0 -n 2 -P $count zsh -c 'zsh -c "$1" > "$2" 2>&1 < /dev/null; print $? > "$2.exit"' run_check
}

print "== unit tests"
node --test tests/*.test.ts
(cd tui-bridge && node --import ./tests/harness/register.mjs --test tests/*.test.ts | grep -E ' (pass|fail) [0-9]+$')

print "== typecheck and view harnesses, $workers at a time"
run_at_once $workers $checks
print "== frame cost harnesses, one at a time"
run_at_once 1 $frame_cost_checks

failed=()
for check in $checks $frame_cost_checks; do
  log=$(log_of $check)
  if [[ $(<$log.exit) != 0 ]]; then
    failed+=($check)
  elif [[ -s $log ]]; then
    tail -1 $log
  else
    print -r -- "ok · $check"
  fi
done
for check in $failed; do
  log=$(log_of $check)
  print -r -- "FAIL · exit $(<$log.exit) · $check"
  cat $log
done
print "== $((${#checks} + ${#frame_cost_checks} - ${#failed})) checks passed, ${#failed} failed"
((${#failed} == 0))
