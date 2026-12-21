// The first-run hint, on a fake pi with pi's real theme:
//   - the first session with no pi-tatui.json gives one info notice (pi draws it as one dim line)
//     naming /tatui-setup, and writes no pi-tatui.json;
//   - later sessions, and a fresh load of pi-tatui as after /reload, give none;
//   - a user who already has a settings file never sees it.
// Usage, from this folder: node --import ./register.mjs check_first_run_hint.ts
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

const fresh = mkdtempSync(join(tmpdir(), "first-run-"));
const settled = mkdtempSync(join(tmpdir(), "first-run-settled-"));
writeFileSync(join(settled, "compact-tool-rows.json"), "{}");
process.env.PI_CODING_AGENT_DIR = fresh;

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { FIRST_RUN_HINT } = await import("../../compact-tool-rows/setup-wizard.ts");

const notices: { message: string; kind: string }[] = [];
/** Load pi-tatui as pi does (a fresh module each time, as a reload does) and start `sessions` sessions. */
async function start(load: number, sessions: number): Promise<void> {
  const { default: rows } = await import(`../../compact-tool-rows/index.ts?load=${load}`);
  const handlers = new Map<string, Function[]>();
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: () => {},
    registerTool: () => {},
    registerMessageRenderer: () => {},
    registerEntryRenderer: () => {},
    registerToolRenderer: () => {},
    appendEntry: () => {},
    getThinkingLevel: () => "medium",
  };
  const ui = {
    theme,
    setWidget: () => {},
    notify: (message: string, kind: string) => notices.push({ message, kind }),
    onTerminalInput: () => () => {},
    setWorkingMessage: () => {},
    setWorkingIndicator: () => {},
    setStatus: () => {},
    setTitle: () => {},
  };
  rows(pi);
  for (let i = 0; i < sessions; i++) for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } });
  for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});
}
const hints = () => notices.filter((notice) => notice.message === FIRST_RUN_HINT);

const failures: string[] = [];
await start(1, 3);
if (hints().length !== 1) failures.push(`the first sessions gave the hint ${hints().length} times, not once`);
if (hints()[0]?.kind !== "info") failures.push(`the hint is a ${hints()[0]?.kind} notice, not info (one dim line)`);
if (existsSync(join(fresh, "pi-tatui.json"))) failures.push("the hint wrote pi-tatui.json");
await start(2, 2);
if (hints().length !== 1) failures.push(`after a reload the hint showed again (${hints().length} in all)`);

process.env.PI_CODING_AGENT_DIR = settled;
notices.length = 0;
await start(3, 1);
if (hints().length) failures.push("a user with a settings file got the hint");

rmSync(fresh, { recursive: true });
rmSync(settled, { recursive: true });
if (failures.length) {
  console.log(failures.map((failure) => `FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log("ok · the first-run hint shows once, as an info notice, writes no pi-tatui.json, stays away after a reload and from a user with a settings file");
process.exit(0);
