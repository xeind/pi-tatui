// /tatui: pick pi-tatui's settings without editing the file. Each setting is one line with its
// choices; ←/→ changes the one under the cursor, and the change draws at once, on a sample row at
// the top and on the rows in the transcript. Enter saves every change to pi-tatui.json; Escape
// gives back the values the session had.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { getAgentDir, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { parseRowSettings } from "./color-settings-format.ts";
import { applyRowSettings, applyTimerSettings, loadRowSettings, loadTimerSettings, rowTheme, runningText, runningTimer, settingsPath, wideStatusGlyph } from "./drawing.ts";
import { VERB_COLUMN, formatRunningDuration } from "./format.ts";
import { runFrames, stopFrames } from "./frame-clock.ts";
import { parsePhaseSettings } from "./phase-format.ts";
import { applyPhaseSettings, loadPhaseSettings } from "./phase-line.ts";
import { parsePlanSettings } from "./plan-format.ts";
import { applyPlanSettings, loadPlanSettings } from "./plan-steps.ts";
import { SETTINGS_FILE } from "./settings-path.ts";
import { PICKER_SETTINGS, type SettingsObject, type SettingValue, settingName, settingsObject, stepValue, valueOf, withValue } from "./settings-picker-format.ts";
import { parseTreeSettings } from "./subagent-format.ts";
import { applyTreeSettings, loadTreeSettings } from "./subagent-tree.ts";
import { parseTimerSettings } from "./time-format.ts";
import { rowWave } from "./wave-format.ts";

const NAME_COLUMN = Math.max(...PICKER_SETTINGS.map((spec) => settingName(spec).length));
/** The sample row's elapsed time loops over 40 s, so the timer passes its 10 s and 30 s steps. */
const SAMPLE_LOOP_MS = 40_000;

/** Draw with `object`'s values now: every setting the rows read while the session runs. */
function preview(object: SettingsObject): void {
  const text = JSON.stringify(object);
  applyRowSettings(parseRowSettings(text).rows);
  applyTimerSettings(parseTimerSettings(text).timer);
  applyPhaseSettings(parsePhaseSettings(text).phase);
  applyPlanSettings(parsePlanSettings(text).plan);
  applyTreeSettings(parseTreeSettings(text).tree);
}

/** Read the settings file again, as a session start does: the values in force after Escape or Enter. */
function reload(): void {
  loadRowSettings();
  loadTimerSettings();
  loadPhaseSettings();
  loadPlanSettings();
  loadTreeSettings();
}

/** Write pi-tatui.json in one step, so no reader sees half a file. */
function save(object: SettingsObject): string {
  const path = `${getAgentDir()}/${SETTINGS_FILE}`;
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, `${JSON.stringify(object, null, 2)}\n`);
  renameSync(partial, path);
  return path;
}

/** A running test command, drawn as the transcript draws one with the values being picked. */
function sampleRow(width: number, now: number, theme: Theme): string {
  const ms = now % SAMPLE_LOOP_MS;
  const timer = runningTimer(formatRunningDuration(ms), ms, theme);
  const head = `${wideStatusGlyph("running", theme, false, 0, 0, rowWave("command", "test"))} ${runningText(`${"test".padEnd(VERB_COLUMN)} npm test`, now, theme, false)}`;
  const gap = Math.max(1, width - visibleWidth(head) - visibleWidth(timer));
  return truncateToWidth(`${head}${" ".repeat(gap)}${timer}`, width, "");
}

function choiceText(choice: SettingValue): string {
  return typeof choice === "boolean" ? (choice ? "on" : "off") : choice;
}

export function registerSettingsPicker(pi: ExtensionAPI): void {
  pi.registerCommand("tatui", {
    description: "Pick pi-tatui's settings: ←→ changes one and shows it at once, Enter saves to pi-tatui.json, Escape keeps the old values",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;
      const path = settingsPath();
      const original = settingsObject(existsSync(path) ? readFileSync(path, "utf8") : undefined);
      if (!original) {
        ctx.ui.notify(`pi-tatui: ${path} is not a JSON object; fix it, or move it away, before /tatui changes it.`, "warning");
        return;
      }
      let edited = original;
      const saved = await ctx.ui.custom<boolean>(
        (tui, theme, keybindings, done) => {
          let cursor = 0;
          const frames = {};
          runFrames(frames, () => {
            tui.requestRender();
            return true;
          });
          const finish = (keep: boolean) => {
            stopFrames(frames);
            done(keep);
          };
          return {
            render(width: number): string[] {
              const rows = rowTheme(theme);
              const visible = Math.max(3, Math.min(PICKER_SETTINGS.length, tui.terminal.rows - 8));
              const first = Math.max(0, Math.min(cursor - Math.floor(visible / 2), PICKER_SETTINGS.length - visible));
              const lines = [rows.fg("accent", "pi-tatui settings"), sampleRow(width, Date.now(), rows), ""];
              for (const [index, spec] of PICKER_SETTINGS.slice(first, first + visible).entries()) {
                const at = first + index === cursor;
                const value = valueOf(edited, spec);
                const changed = value !== valueOf(original, spec);
                const choices = spec.choices.map((choice) => (choice === value ? rows.bold(rows.fg("accent", choiceText(choice))) : rows.fg("dim", choiceText(choice))));
                const name = settingName(spec).padEnd(NAME_COLUMN);
                const note = spec.afterReload ? rows.fg("dim", "  (after /reload)") : "";
                lines.push(`${at ? rows.fg("accent", "›") : " "}${changed ? rows.fg("warning", "•") : " "}${at ? name : rows.fg("muted", name)}  ${choices.join("  ")}${note}`);
              }
              lines.push("", rows.fg("dim", `↑↓ setting · ←→ choice · enter saves to ${SETTINGS_FILE} · esc cancels`));
              return lines.map((line) => truncateToWidth(line, width, ""));
            },
            handleInput(data: string) {
              if (keybindings.matches(data, "tui.select.cancel")) finish(false);
              else if (keybindings.matches(data, "tui.select.confirm")) finish(true);
              else if (keybindings.matches(data, "tui.select.up")) cursor = (cursor - 1 + PICKER_SETTINGS.length) % PICKER_SETTINGS.length;
              else if (keybindings.matches(data, "tui.select.down")) cursor = (cursor + 1) % PICKER_SETTINGS.length;
              else if (matchesKey(data, "left") || matchesKey(data, "right")) {
                const spec = PICKER_SETTINGS[cursor];
                edited = withValue(edited, spec, stepValue(edited, spec, matchesKey(data, "left") ? -1 : 1));
                preview(edited);
              } else return;
              tui.requestRender();
            },
            invalidate() {},
          };
        },
        { blocked: { kind: "question", message: "Pick pi-tatui's settings" } },
      );
      if (saved && edited !== original) {
        try {
          ctx.ui.notify(`pi-tatui: saved to ${save(edited)}`, "info");
        } catch (error) {
          ctx.ui.notify(`pi-tatui: could not save the settings: ${(error as Error).message}`, "error");
        }
      }
      reload();
    },
  });
}
