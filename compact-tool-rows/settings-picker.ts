// /tatui: pick pi-tatui's settings without editing the file. Each setting is one line with its
// choices; ←/→ changes the one under the cursor, and the change draws at once, on a sample row at
// the top and on the rows in the transcript. Enter saves every change to pi-tatui.json; Escape
// gives back the values the session had.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { getAgentDir, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { parseRowSettings, withOwnColors } from "./color-settings-format.ts";
import { setHoldWhenHidden, setMotion } from "../tui-bridge/frame-clock.ts";
import { parseMotionSettings } from "./motion-format.ts";
import { parseLoaderSettings } from "./matrix-loader-format.ts";
import { applyLoaderSettings, loadLoaderSettings, loaderStyle, loaderText, packedLoader, toolLoader } from "./matrix-loaders.ts";
import { applyColorSettings, applyRowSettings, applyTimerSettings, loadColorSettings, loadMotionSettings, loadRowSettings, loadTimerSettings, rowTheme, runningText, runningTimer, settingsPath, wavesTheme, wideStatusGlyph } from "./drawing.ts";
import { VERB_COLUMN, formatRunningDuration } from "./format.ts";
import { runFrames, stopFrames } from "./frame-clock.ts";
import { parsePhaseSettings } from "./phase-format.ts";
import { applyPhaseSettings, loadPhaseSettings } from "./phase-line.ts";
import { parsePlanSettings } from "./plan-format.ts";
import { applyPlanSettings, loadPlanSettings } from "./plan-steps.ts";
import { SETTINGS_FILE } from "./settings-path.ts";
import {
  PICKER_SETTINGS,
  PRESET_NAMES,
  type SettingsObject,
  type SettingValue,
  presetOf,
  settingName,
  settingsObject,
  stepValue,
  valueOf,
  withPreset,
  withValue,
} from "./settings-picker-format.ts";
import { parseTreeSettings } from "./subagent-format.ts";
import { applyTreeSettings, loadTreeSettings } from "./subagent-tree.ts";
import { parseTimerSettings } from "./time-format.ts";
import { findTheme, listThemes, themedObject } from "./themes.ts";
import { rowWave } from "./wave-format.ts";

const PRESET_LINE = "preset";
const NAME_COLUMN = Math.max(PRESET_LINE.length, ...PICKER_SETTINGS.map((spec) => settingName(spec).length));
/** The preset line, then one line per setting. */
const LINES = PICKER_SETTINGS.length + 1;
/** The sample row's elapsed time loops over 40 s, so the timer passes its 10 s and 30 s steps. */
const SAMPLE_LOOP_MS = 40_000;

/**
 * Draw with `object`'s values now, over the theme it names: every setting the rows read while the
 * session runs, and the colours. `tokens` are the names of pi's theme colours.
 */
export function preview(object: SettingsObject, tokens: readonly string[]): void {
  const text = JSON.stringify(themedObject(object));
  applyColorSettings(text, tokens);
  applyRowSettings(parseRowSettings(text).rows);
  applyTimerSettings(parseTimerSettings(text).timer);
  applyPhaseSettings(parsePhaseSettings(text).phase);
  applyPlanSettings(parsePlanSettings(text).plan);
  applyTreeSettings(parseTreeSettings(text).tree);
  const { motion, holdWhenHidden } = parseMotionSettings(text);
  setMotion(motion);
  setHoldWhenHidden(holdWhenHidden);
  const { loaders, pack } = parseLoaderSettings(text);
  applyLoaderSettings(loaders, pack);
}

/** Read the settings file again, as a session start does: the values in force after Escape or Enter. */
export function reload(tokens: readonly string[]): void {
  loadColorSettings(tokens);
  loadRowSettings();
  loadTimerSettings();
  loadPhaseSettings();
  loadPlanSettings();
  loadTreeSettings();
  loadMotionSettings();
  loadLoaderSettings();
}

/**
 * Write pi-tatui.json in one step, so no reader sees half a file. Colours that give what the named
 * theme (or pi's theme) already gives are left out, so they never pin a colour over the theme's.
 */
export function save(object: SettingsObject): string {
  const path = `${getAgentDir()}/${SETTINGS_FILE}`;
  const partial = `${path}.${process.pid}.partial`;
  const theme = typeof object.theme === "string" ? findTheme(object.theme) : undefined;
  writeFileSync(partial, `${JSON.stringify(withOwnColors(object, theme?.settings ?? {}), null, 2)}\n`);
  renameSync(partial, path);
  return path;
}

/** A running test command, drawn as the transcript draws one with the values being picked. */
export function sampleRow(width: number, now: number, theme: Theme): string {
  const ms = now % SAMPLE_LOOP_MS;
  const timer = runningTimer(formatRunningDuration(ms), ms, theme);
  // The glyph a running `npm test` row draws: its loader under matrix (index.ts), else its wave.
  const glyph = loaderStyle() === "matrix" ? loaderText(packedLoader(toolLoader("command", "test"), "sample"), wavesTheme(theme), { now, key: "sample" })[0] : wideStatusGlyph("running", theme, false, 0, 0, rowWave("command", "test"));
  const head = `${glyph} ${runningText(`${"test".padEnd(VERB_COLUMN)} npm test`, now, theme, false)}`;
  const gap = Math.max(1, width - visibleWidth(head) - visibleWidth(timer));
  return truncateToWidth(`${head}${" ".repeat(gap)}${timer}`, width, "");
}

function choiceText(choice: SettingValue): string {
  return typeof choice === "boolean" ? (choice ? "on" : "off") : choice;
}

export function registerSettingsPicker(pi: ExtensionAPI): void {
  pi.registerCommand("tatui", {
    description: "Pick pi-tatui's settings: ←→ changes one and shows it at once, Enter saves to pi-tatui.json, Escape keeps the old values. /tatui theme [name] lists or switches themes",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const tokens = Object.keys(ctx.ui.theme.colors);
      const path = settingsPath();
      const original = settingsObject(existsSync(path) ? readFileSync(path, "utf8") : undefined);
      if (!original) {
        ctx.ui.notify(`pi-tatui: ${path} is not a JSON object; fix it, or move it away, before /tatui changes it.`, "warning");
        return;
      }
      const [word, name] = args.trim().split(/\s+/);
      if (word === "theme") {
        switchTheme(name, original, tokens, ctx.ui.notify.bind(ctx.ui));
        return;
      }
      let edited = original;
      const shownOriginal = themedObject(original);
      let shown = shownOriginal;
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
              const visible = Math.max(3, Math.min(LINES, tui.terminal.rows - 8));
              const first = Math.max(0, Math.min(cursor - Math.floor(visible / 2), LINES - visible));
              const lines = [rows.fg("accent", "pi-tatui settings"), sampleRow(width, Date.now(), rows), ""];
              const line = (index: number, name: string, choices: readonly SettingValue[], value: SettingValue | undefined, changed: boolean, note = "") => {
                const at = index === cursor;
                const labels = choices.map((choice) => (choice === value ? rows.bold(rows.fg("accent", choiceText(choice))) : rows.fg("dim", choiceText(choice))));
                const padded = name.padEnd(NAME_COLUMN);
                return `${at ? rows.fg("accent", "›") : " "}${changed ? rows.fg("warning", "•") : " "}${at ? padded : rows.fg("muted", padded)}  ${labels.join("  ")}${note}`;
              };
              for (let index = first; index < first + visible; index++) {
                if (index === 0) {
                  // No preset is lit once a single setting differs from every preset.
                  const preset = presetOf(shown);
                  lines.push(line(0, PRESET_LINE, PRESET_NAMES, preset, preset !== presetOf(shownOriginal)));
                  continue;
                }
                const spec = PICKER_SETTINGS[index - 1];
                const value = valueOf(shown, spec);
                lines.push(line(index, settingName(spec), spec.choices, value, value !== valueOf(shownOriginal, spec), spec.afterReload ? rows.fg("dim", "  (after /reload)") : ""));
              }
              lines.push("", rows.fg("dim", `↑↓ setting · ←→ choice · enter saves to ${SETTINGS_FILE} · esc cancels`));
              return lines.map((line) => truncateToWidth(line, width, ""));
            },
            handleInput(data: string) {
              if (keybindings.matches(data, "tui.select.cancel")) finish(false);
              else if (keybindings.matches(data, "tui.select.confirm")) finish(true);
              else if (keybindings.matches(data, "tui.select.up")) cursor = (cursor - 1 + LINES) % LINES;
              else if (keybindings.matches(data, "tui.select.down")) cursor = (cursor + 1) % LINES;
              else if (matchesKey(data, "left") || matchesKey(data, "right")) {
                const step = matchesKey(data, "left") ? -1 : 1;
                if (cursor === 0) {
                  // From no preset, → takes the first and ← the last.
                  const at = PRESET_NAMES.indexOf(presetOf(shown) as (typeof PRESET_NAMES)[number]);
                  const next = at < 0 ? (step > 0 ? 0 : PRESET_NAMES.length - 1) : (at + step + PRESET_NAMES.length) % PRESET_NAMES.length;
                  edited = withPreset(edited, PRESET_NAMES[next]);
                } else {
                  const spec = PICKER_SETTINGS[cursor - 1];
                  edited = withValue(edited, spec, stepValue(shown, spec, step));
                }
                shown = themedObject(edited);
                preview(edited, tokens);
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
      reload(tokens);
    },
  });
}

/** /tatui theme: list the themes, or switch to `name` at once and save it in pi-tatui.json. */
function switchTheme(name: string | undefined, settings: SettingsObject, tokens: readonly string[], notify: (message: string, kind: "info" | "warning" | "error") => void): void {
  const themes = listThemes();
  if (!name) {
    const current = settings.theme;
    const width = Math.max(...themes.map((theme) => theme.name.length));
    const lines = themes.map((theme) => `${theme.name === current ? "●" : " "} ${theme.name.padEnd(width)}  ${theme.description}${theme.source === "user" ? " (yours)" : ""}`);
    notify(["pi-tatui themes (/tatui theme <name> switches):", ...lines].join("\n"), "info");
    return;
  }
  if (!findTheme(name)) {
    notify(`pi-tatui: no theme "${name}"; /tatui theme lists them`, "warning");
    return;
  }
  try {
    save({ ...settings, theme: name });
  } catch (error) {
    notify(`pi-tatui: could not save the theme: ${(error as Error).message}`, "error");
    return;
  }
  reload(tokens);
  notify(`pi-tatui: theme ${name}`, "info");
}
