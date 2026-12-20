// /tatui-setup: pick a theme, a motion, the loaders (a style, and a pack for matrix) and the plugins in five steps, the way an
// oh-my-zsh install asks. Each step draws a small sample transcript (a tool row, a subagent tree, the board, a code
// panel) with the choices applied, live as the cursor moves. Enter on the last step saves
// pi-tatui.json with $schema; Escape at any step leaves the file and the session as they were.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, highlightCode, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { MOTIONS } from "../tui-bridge/frame-clock.ts";
import { panelRows } from "./code-panel.ts";
import { LOADER_PACKS, LOADER_STYLES } from "./matrix-loader-format.ts";
import { rowTheme } from "./drawing.ts";
import { runFrames, stopFrames } from "./frame-clock.ts";
import { listPlugins } from "./plugins.ts";
import { SETTINGS_FILE } from "./settings-path.ts";
import { preview, reload, sampleRow, save } from "./settings-picker.ts";
import { settingsObject, type SettingsObject } from "./settings-picker-format.ts";
import { LOADER_NOTES, MOTION_NOTES, PACK_NOTES, WIZARD_STEPS, type WizardChoices, initialChoices, themeChoices, wizardSettings } from "./setup-wizard-format.ts";
import { boardLines } from "./subagent-board.ts";
import type { Workflow } from "./subagent-format.ts";
import { sampleTree } from "./subagent-tree.ts";
import { listThemes, settingsPath } from "./themes.ts";

const SAMPLE_CODE = 'const theme = "neon";\nrender(theme);';
/** A panel needs this many columns; narrower, the sample shows the code as plain lines. */
const PANEL_MIN_WIDTH = 12;
/** Lines the wizard draws around the sample and the list: header, gaps, hint. */
const CHROME_LINES = 5;
/** Rows pi keeps below the wizard (its footer), and one spare: seen live, 2 cut the hint line at 24 rows. */
const PI_ROWS = 4;
/** The loaders step lists the styles, then the packs under a heading line: one list for the cursor. */
const LOADER_CHOICES = [...LOADER_STYLES, ...LOADER_PACKS] as const;

/** The workflow the sample tree and board show: one agent working, one done. */
function sampleWorkflow(now: number): Workflow {
  return {
    wid: "tatui-setup-sample",
    name: "sample",
    status: "running",
    startedAt: now - 95_000,
    calls: [
      { key: "review", gen: 1, callId: "s1", agent: "reviewer", phase: "running", startedAt: now - 95_000, tools: 7, lastActivity: now },
      { key: "tests", gen: 1, callId: "s2", agent: "check-fixer", phase: "sealed", startedAt: now - 95_000, endedAt: now - 20_000, tools: 12, result: { status: "ok" } },
    ],
  };
}

/**
 * The $schema path pi-tatui.json names: the package's schema file, relative to the agent folder
 * when the package sits inside it (as `pi install` puts it), else absolute: a path that climbs
 * out of the folder breaks where it holds a symlink, as /tmp does on macOS.
 */
function schemaPath(): string {
  const file = fileURLToPath(new URL("../pi-tatui.schema.json", import.meta.url));
  const path = relative(getAgentDir(), file);
  return path.startsWith("..") || path.startsWith("/") ? file : `./${path}`;
}

/**
 * The sample transcript with the choices in force, `width` cells wide: what each step redraws.
 * Only the plugins left on are drawn. The tree is `tree`, drawn as the transcript draws it today.
 */
function sampleTranscript(width: number, theme: Theme, now: number, off: readonly string[], tree: { render(width: number): readonly string[] }): string[] {
  const rows = rowTheme(theme);
  const on = (name: string) => !off.includes(name);
  const lines: string[] = [];
  lines.push(on("compactRows") ? sampleRow(width, now, rows) : `${theme.fg("toolTitle", "$")} npm test`);
  if (on("subagentTree")) lines.push(...tree.render(width + 1));
  if (on("board")) {
    const item = { name: "sample", state: "working" as const, done: 1, total: 2, key: "review", agent: "reviewer", tools: 7, action: "reading settings-picker.ts", ranMs: 95_000 };
    lines.push(...boardLines([item], width, rowTheme(theme, "board")));
  }
  const panel = on("codePanel") && width >= PANEL_MIN_WIDTH;
  lines.push(...(panel ? panelRows(SAMPLE_CODE, "ts", width, rows, highlightCode) : SAMPLE_CODE.split("\n").map((line) => theme.fg("mdCodeBlock", line))));
  return lines;
}

/** One list line: the cursor, a mark, a name in its column and a note. */
function listLine(theme: Theme, at: boolean, mark: string, name: string, column: number, note: string): string {
  const padded = name.padEnd(column);
  return `${at ? theme.fg("accent", "›") : " "} ${mark} ${at ? theme.bold(padded) : padded}  ${theme.fg("dim", note)}`;
}

export const FIRST_RUN_HINT = "pi-tatui: run /tatui-setup to pick a theme and plugins";

/**
 * Where pi-tatui notes that it gave the first-run hint: a file of its own, so the hint never
 * creates pi-tatui.json (whose absence is what asks for the hint).
 */
function hintMarker(): string {
  return join(getAgentDir(), "tatui", "first-run-hint");
}

export function registerSetupWizard(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI || existsSync(settingsPath()) || existsSync(hintMarker())) return;
    try {
      mkdirSync(dirname(hintMarker()), { recursive: true });
      writeFileSync(hintMarker(), `${new Date().toISOString()}\n`);
    } catch {
      return; // Without the note the hint would show at every start: better never.
    }
    // pi draws an info notice as one dim line.
    ctx.ui.notify(FIRST_RUN_HINT, "info");
  });
  pi.registerCommand("tatui-setup", {
    description: "Set up pi-tatui: pick a theme, motion, loaders and plugins on a live sample; Enter on the last step saves pi-tatui.json, Escape changes nothing",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;
      const tokens = Object.keys(ctx.ui.theme.colors);
      const path = settingsPath();
      const file = settingsObject(existsSync(path) ? readFileSync(path, "utf8") : undefined);
      if (!file) {
        ctx.ui.notify(`pi-tatui: ${path} is not a JSON object; fix it, or move it away, before /tatui-setup changes it.`, "warning");
        return;
      }
      const themes = listThemes();
      const themeSettings = new Map(themes.map((theme) => [theme.name, theme.settings] as const));
      const plugins = listPlugins();
      const names = plugins.map((plugin) => plugin.name);
      const first = initialChoices(file, themeSettings, names, themes.some((theme) => theme.name === "default") ? "default" : (themes[0]?.name ?? "default"));
      let choices: WizardChoices = first;
      const settingsFor = (picked: WizardChoices): SettingsObject => wizardSettings(file, picked, themeSettings.get(picked.theme) ?? {}, names, schemaPath());
      /** Settings in pi-tatui.json, other than those the wizard writes, that win over any theme. */
      const own = Object.keys(file).filter((key) => !["$schema", "theme", "motion", "loaders", "loaderPack", "plugins", "chatAnimations"].includes(key));

      const saved = await ctx.ui.custom<boolean>(
        (tui, theme, keybindings, done) => {
          let step = 0;
          let cursor = Math.max(0, themes.findIndex((entry) => entry.name === choices.theme));
          const tree = sampleTree(sampleWorkflow(Date.now()), theme);
          const frames = {};
          runFrames(frames, () => {
            tree.redraw();
            tui.requestRender();
            return true;
          });
          const finish = (keep: boolean) => {
            stopFrames(frames);
            tree.close();
            done(keep);
          };
          const length = () => [themes.length, MOTIONS.length, LOADER_CHOICES.length, plugins.length, 0][step];
          /** The list line the cursor is on: on the loaders step, the packs sit one line down, under their heading. */
          const cursorLine = () => (WIZARD_STEPS[step] === "loaders" && cursor >= LOADER_STYLES.length ? cursor + 1 : cursor);
          const startStep = (next: number) => {
            step = next;
            const name = WIZARD_STEPS[step];
            cursor = name === "theme" ? Math.max(0, themes.findIndex((entry) => entry.name === choices.theme)) : name === "motion" ? MOTIONS.indexOf(choices.motion) : name === "loaders" ? LOADER_STYLES.indexOf(choices.loaders) : 0;
          };
          const pick = (next: WizardChoices) => {
            choices = next;
            preview(settingsFor(choices), tokens);
          };
          const listLines = (): string[] => {
            const rows = rowTheme(theme);
            const name = WIZARD_STEPS[step];
            if (name === "theme") {
              const column = Math.max(...themes.map((entry) => entry.name.length));
              return themes.map((entry, index) =>
                listLine(rows, index === cursor, entry.name === choices.theme ? rows.fg("accent", "●") : "○", entry.name, column, `${entry.description}${entry.source === "user" ? " (yours)" : ""}${entry.problems.length ? ` (${entry.problems.length} faults)` : ""}`),
              );
            }
            if (name === "motion") {
              return MOTIONS.map((motion, index) => listLine(rows, index === cursor, motion === choices.motion ? rows.fg("accent", "●") : "○", motion, 7, MOTION_NOTES[motion]));
            }
            if (name === "loaders") {
              const column = Math.max(...LOADER_CHOICES.map((choice) => choice.length));
              const mark = (on: boolean) => (on ? rows.fg("accent", "●") : "○");
              return [
                ...LOADER_STYLES.map((style, index) => listLine(rows, index === cursor, mark(style === choices.loaders), style, column, LOADER_NOTES[style])),
                rows.fg("dim", "  pack, for matrix"),
                ...LOADER_PACKS.map((pack, index) =>
                  listLine(rows, LOADER_STYLES.length + index === cursor, choices.loaders === "matrix" ? mark(pack === choices.pack) : rows.fg("dim", pack === choices.pack ? "●" : "○"), pack, column, PACK_NOTES[pack]),
                ),
              ];
            }
            if (name === "plugins") {
              const column = Math.max(...names.map((plugin) => plugin.length));
              return plugins.map((plugin, index) => listLine(rows, index === cursor, choices.off.includes(plugin.name) ? rows.fg("dim", "[ ]") : rows.fg("success", "[x]"), plugin.name, column, plugin.description));
            }
            const off = choices.off.length ? choices.off.join(", ") : "none";
            const changedPlugins = choices.off.join() !== first.off.join();
            return [
              `theme    ${rows.bold(choices.theme)}`,
              `motion   ${rows.bold(choices.motion)}`,
              `loaders  ${rows.bold(choices.loaders === "matrix" ? `matrix · ${choices.pack}` : choices.loaders)}`,
              `plugins  off: ${off}${changedPlugins ? rows.fg("dim", " (pi reloads to apply)") : ""}`,
              ...(own.length ? [rows.fg("dim", `${SETTINGS_FILE} keeps ${own.length} setting${own.length === 1 ? "" : "s"} of its own (${own.join(", ")}); they win over the theme`)] : []),
            ];
          };
          return {
            render(fullWidth: number): string[] {
              // The last cell stays blank: pi's full screen draws its scrollbar there.
              const width = Math.max(1, fullWidth - 1);
              const rows = rowTheme(theme);
              const steps = WIZARD_STEPS.map((name, index) => (index === step ? rows.bold(rows.fg("accent", name)) : rows.fg(index < step ? "muted" : "dim", name))).join(rows.fg("dim", " › "));
              const wide = `${rows.fg("accent", "pi-tatui setup")}  ${steps}`;
              // Narrow, the header names the step and its place instead of every step.
              const header = visibleWidth(wide) <= width ? wide : `${rows.bold(rows.fg("accent", WIZARD_STEPS[step]))} ${rows.fg("dim", `${step + 1}/${WIZARD_STEPS.length}`)}`;
              const sample = sampleTranscript(width, theme, Date.now(), choices.off, tree.view);
              const list = listLines();
              const room = Math.max(3, tui.terminal.rows - sample.length - CHROME_LINES - PI_ROWS);
              const top = Math.max(0, Math.min(cursorLine() - Math.floor(room / 2), list.length - room));
              const hint =
                step === WIZARD_STEPS.length - 1
                  ? `enter saves to ${SETTINGS_FILE} · ← back · esc cancels`
                  : `↑↓ move${WIZARD_STEPS[step] === "plugins" ? " · space turns on or off" : ""} · enter next${step > 0 ? " · ← back" : ""} · esc cancels`;
              const lines = [header, "", ...sample, "", ...list.slice(top, top + room), "", rows.fg("dim", hint)];
              return lines.map((line) => truncateToWidth(line, width, ""));
            },
            handleInput(data: string) {
              const name = WIZARD_STEPS[step];
              if (keybindings.matches(data, "tui.select.cancel")) return finish(false);
              if (keybindings.matches(data, "tui.select.confirm")) {
                if (step === WIZARD_STEPS.length - 1) return finish(true);
                startStep(step + 1);
              } else if (keybindings.matches(data, "tui.select.up") || keybindings.matches(data, "tui.select.down")) {
                if (length() === 0) return;
                const move = keybindings.matches(data, "tui.select.up") ? -1 : 1;
                cursor = (cursor + move + length()) % length();
                if (name === "theme") pick(themeChoices(file, themes[cursor].name, themes[cursor].settings, names));
                if (name === "motion") pick({ ...choices, motion: MOTIONS[cursor] });
                // A pack is drawn by matrix alone: picking one picks matrix too, so the sample shows it.
                if (name === "loaders") pick(cursor < LOADER_STYLES.length ? { ...choices, loaders: LOADER_STYLES[cursor] } : { ...choices, loaders: "matrix", pack: LOADER_PACKS[cursor - LOADER_STYLES.length] });
              } else if (data === " " && name === "plugins") {
                const plugin = names[cursor];
                pick({ ...choices, off: choices.off.includes(plugin) ? choices.off.filter((other) => other !== plugin) : [...choices.off, plugin] });
              } else if ((matchesKey(data, "left") || matchesKey(data, "backspace")) && step > 0) startStep(step - 1);
              else return;
              tui.requestRender();
            },
            invalidate() {},
          };
        },
        { blocked: { kind: "question", message: "Set up pi-tatui" } },
      );
      if (!saved) {
        reload(tokens);
        return;
      }
      try {
        ctx.ui.notify(`pi-tatui: saved to ${save(settingsFor(choices))}`, "info");
      } catch (error) {
        ctx.ui.notify(`pi-tatui: could not save the settings: ${(error as Error).message}`, "error");
        reload(tokens);
        return;
      }
      // Plugins are read when pi-tatui loads: a change needs pi to load it again.
      if (choices.off.join() !== first.off.join()) await ctx.reload();
      else reload(tokens);
    },
  });
}
