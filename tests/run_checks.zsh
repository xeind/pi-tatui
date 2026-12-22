#!/bin/zsh
# pi-tatui's checks: the unit tests, the typecheck, and the harnesses that drive its real views
# against the newest pi under ~/.pi/agent/install/releases (or PI_TATUI_PI_RELEASE; see
# tests/harness/pi-release.mjs). Needs `npm install` first. Stops at the first failing check.
# Usage, from the repository root: npm test
set -euo pipefail
cd "${0:A:h}/.."
harness=tests/harness

print "== unit tests"
node --test tests/*.test.ts

print "== typecheck"
npx tsc -p tsconfig.json

print "== click harness"
(cd $harness && node --import ./register.mjs simulate_clicks.ts)

print "== subagent tree polling harness"
(cd $harness && node --import ./register.mjs simulate_tree_sessions.ts)

print "== palette theme harness"
(cd $harness && node --import ./register.mjs simulate_palette_theme.ts)

print "== code panel harness"
(cd $harness && node --import ./register.mjs simulate_code_panel.ts | tail -1)
(cd $harness && node --import ./register.mjs check_code_panel_system.ts | tail -1)
(cd $harness && node --import ./register.mjs check_quote_edge.ts | tail -1)

print "== row regression checks"
(cd $harness && node --import ./register.mjs check_expand_toggle_rows.ts | tail -1)
(cd $harness && node --import ./register.mjs check_repeated_failure_count.ts | tail -1)
(cd $harness && node --import ./register.mjs check_row_widths.ts | tail -1)
(cd $harness && node --import ./register.mjs check_row_widths.ts sweep | tail -1)
(cd $harness && node --import ./register.mjs check_open_group_codes.ts | tail -1)
(cd $harness && node --import ./register.mjs check_render_wrapping.ts | head -1)
(cd $harness && node --import ./register.mjs check_compaction_click.ts | tail -1)
(cd $harness && node --import ./register.mjs check_breathing_waves.ts | tail -1)
(cd $harness && node --import ./register.mjs check_git_dots.ts | tail -1)
(cd $harness && node --import ./register.mjs check_control_codes.ts | tail -1)
(cd $harness && node --import ./register.mjs check_finished_tree_cache.ts | tail -1)
(cd $harness && node --import ./register.mjs check_finish_lines.ts | tail -1)
(cd $harness && node --import ./register.mjs check_scrollbar_cell.ts | tail -1)
(cd $harness && node --import ./register.mjs check_scrollbar_tool_rows.ts | tail -1)
(cd $harness && node --import ./register.mjs check_scrollbar_map.ts | tail -1)
(cd $harness && node --import ./register.mjs check_word_tags.ts | tail -1)
(cd $harness && node --import ./register.mjs check_word_tags.ts patch-off | tail -1)
(cd $harness && node --import ./register.mjs check_subagent_board.ts | tail -1)
(cd $harness && node --import ./register.mjs check_matrix_loaders.ts | tail -1)
(cd $harness && node --import ./register.mjs check_hover_bg.ts | tail -1)
(cd $harness && node --import ./register.mjs check_thinking_action.ts | tail -1)
(cd $harness && node --import ./register.mjs check_call_key_names.ts | tail -1)
(cd $harness && node --import ./register.mjs check_running_text_change.ts | tail -1)
(cd $harness && node --import ./register.mjs check_phase_text.ts | tail -1)
(cd $harness && node --import ./register.mjs check_colour_fades.ts | tail -1)
(cd $harness && node --import ./register.mjs check_fade_terminal_colours.ts | tail -1)
(cd $harness && node --import ./register.mjs check_title_state.ts | tail -1)
(cd $harness && node --import ./register.mjs check_live_tail.ts | tail -1)
(cd $harness && node --import ./register.mjs check_timer_counts.ts | tail -1)
(cd $harness && node --import ./register.mjs check_wave_colours.ts | tail -1)
(cd $harness && node --import ./register.mjs check_box_exit_status.ts | tail -1)
(cd $harness && node --import ./register.mjs check_panel_note.ts | tail -1)
(cd $harness && node --import ./register.mjs check_printed_file_colours.ts | tail -1)
(cd $harness && node --import ./register.mjs check_overflow_notice.ts | tail -1)
(cd $harness && node --import ./register.mjs check_rare_markers.ts | tail -1)
(cd $harness && node --import ./register.mjs check_plan_rows.ts | tail -1)
(cd $harness && node --import ./register.mjs check_patch_guards.ts | tail -1)
(cd $harness && node --import ./register.mjs check_status_registry.ts | tail -1)
(cd $harness && node --import ./register.mjs check_thinking_hook.ts | tail -1)
(cd $harness && node --import ./register.mjs check_settings_picker.ts | tail -1)
(cd $harness && node --import ./register.mjs check_presets_status.ts | tail -1)
(cd $harness && node --import ./register.mjs check_themes.ts | tail -1)
(cd $harness && node --import ./register.mjs check_plugins.ts | tail -1)
(cd $harness && node --import ./register.mjs check_setup_wizard.ts | tail -1)
(cd $harness && node --import ./register.mjs check_first_run_hint.ts | tail -1)
(cd $harness && node --import ./register.mjs check_subagent_board.ts plugin-off | tail -1)
(cd $harness && node --import ./register.mjs check_finish_lines.ts plugin-off | tail -1)
(cd $harness && node --import ./register.mjs check_settings_schema.ts | tail -1)
(cd $harness && node --import ./register.mjs check_color_overrides.ts | tail -1)
(cd $harness && node --import ./register.mjs check_tool_row_override.ts | tail -1)
(cd $harness && node --import ./register.mjs check_motion.ts | tail -1)
(cd $harness && node --import ./register.mjs check_pi_release.ts | tail -1)
(cd $harness && node --import ./register.mjs check_failure_arrival.ts | tail -1)
(cd $harness && node --import ./register.mjs check_stagger_settle.ts | tail -1)
(cd $harness && node --import ./register.mjs check_line_count_ease.ts | tail -1)
(cd $harness && node --import ./register.mjs check_turn_summary.ts | tail -1)
(cd $harness && node --import ./register.mjs check_user_bash_rows.ts | tail -1)
(cd $harness && node --import ./register.mjs check_confirm_keys.ts | tail -1)
(cd $harness && node --import ./register.mjs check_git_tip_ink.ts | tail -1)
(cd $harness && node --import ./register.mjs check_chat_animations.ts | tail -1)
(cd $harness && node --import ./register.mjs check_chat_animation_tool.ts | tail -1)
(cd $harness && node --import ./register.mjs check_stage_compositor.ts | tail -1)
(cd $harness && node --import ./register.mjs check_confetti.ts | tail -1)
(cd $harness && node --import ./register.mjs check_screen_fx.ts | tail -1)
(cd $harness && node --import ./register.mjs check_screen_layer.ts | tail -1)
(cd $harness && node --import ./register.mjs check_toasts.ts | tail -1)
(cd $harness && node --import ./register.mjs check_toasts.ts plugins | tail -1)
(cd $harness && node --import ./register.mjs check_motion_hold.ts | tail -1)
(cd $harness && node --import ./register.mjs check_copy_under_layers.ts | tail -1)
(cd $harness && node --import ./register.mjs check_dashboard.ts | tail -1)
(cd $harness && node --import ./register.mjs check_dashboard_select.ts | tail -1)
(cd $harness && node --import ./register.mjs check_session_dashboard.ts | tail -1)
(cd $harness && node --import ./register.mjs check_compact_replay.ts | tail -1)
(cd $harness && node --import ./register.mjs check_draw_sdk.ts | tail -1)
(cd $harness && node --import ./register.mjs check_tui_widget.ts | tail -1)
(cd $harness && node --import ./register.mjs check_external_import.ts | tail -1)

print "== tui-bridge"
npx tsc -p tui-bridge/tsconfig.json
(cd tui-bridge && node --import ./tests/harness/register.mjs --test tests/*.test.ts | grep -E ' (pass|fail) [0-9]+$')
(cd tui-bridge && node --import ./tests/harness/register.mjs tests/print_meters.ts | tail -1)
