// A user's ! and !! runs as one compact row (card user-bash-compact-row), through pi's real
// BashExecutionComponent and pi-tatui's wrapper, on a fake clock:
//   - collapsed, a run is one row: its mark (! in mdLink, !! dim), the command, and at the right
//     "running" and the time so far, then the exit (error colour when it failed) and the time it took;
//   - a run restored from history shows its exit but no time; expanded (ctrl+o), pi draws its box;
//   - every row fits widths 8-160 and keeps its style codes whole.
// Usage, from this folder: node --import ./register.mjs check_user_bash_rows.ts
import { BashExecutionComponent } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import userMessageBar from "../../user-message-bar.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000;
Date.now = () => clock;

const handlers = new Map<string, Function[]>();
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  registerCommand: () => {},
  events: { on: () => () => {} },
};
const ui = { theme, notify: () => {}, onTerminalInput: () => () => {}, setWidget: () => {} };
userMessageBar(pi as never);
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

const tui = { requestRender: () => {} } as never;
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
const code = (color: unknown) => theme.style("\0", { fg: color }).split("\0")[0].replace(/[[\]\\^$.|?*+()]/g, "\\$&");
/** Whether `text` is drawn in `color`: its code comes right before the text, past other codes only. */
const inColor = (line: string, color: unknown, text: string) => new RegExp(`${code(color)}(?:\\x1b\\[[0-9;:]*m)*${text.replace(/[!.]/g, "\\$&")}`).test(line);
const failures: string[] = [];
const expect = (what: string, ok: boolean, got: unknown) => ok || failures.push(`${what}: ${JSON.stringify(got)}`);
const rows = (run: BashExecutionComponent, width = 100) => [...run.render(width)];

// ! git status: running, then done.
const status = new BashExecutionComponent("git status --short", tui, false, 1);
let drawn = rows(status);
expect("a running ! run is one row", drawn.length === 1, drawn.map(plain));
expect("its mark and command", plain(drawn[0]).startsWith(" !  git status --short"), plain(drawn[0]));
clock += 2_500;
drawn = rows(status);
expect("running and the time so far", plain(drawn[0]).trimEnd().endsWith("running  2.5s"), plain(drawn[0]));
expect("! in mdLink", inColor(drawn[0], theme.colors.mdLink, "!"), drawn[0]);
status.appendOutput(" M auth.ts\n");
status.setComplete(0, false);
drawn = rows(status);
expect("done: one row, exit and time", drawn.length === 1 && plain(drawn[0]).trimEnd().endsWith("exit 0  2.5s"), drawn.map(plain));
clock += 60_000;
expect("the time holds once done", plain(rows(status)[0]).trimEnd().endsWith("exit 0  2.5s"), plain(rows(status)[0]));

// !! npm test that fails.
const tests = new BashExecutionComponent("npm test", tui, true, 1);
rows(tests);
clock += 12_000;
tests.setComplete(1, false);
drawn = rows(tests);
expect("!! failed: exit 1 and time", plain(drawn[0]).startsWith(" !! npm test") && plain(drawn[0]).trimEnd().endsWith("exit 1  12s"), plain(drawn[0]));
expect("!! dim", inColor(drawn[0], theme.colors.dim, "!!"), drawn[0]);
expect("exit 1 in the error colour", inColor(drawn[0], theme.colors.error, "exit 1"), drawn[0]);

// A run restored from history: done before it was drawn, so no time.
const restored = new BashExecutionComponent("ls -la", tui, false, 1);
restored.setComplete(0, false);
drawn = rows(restored);
expect("restored: exit, no time", plain(drawn[0]).trimEnd().endsWith("exit 0"), plain(drawn[0]));

// Expanded (ctrl+o): pi's own box, with the output.
status.setExpanded(true);
drawn = rows(status).map(plain);
expect("expanded is pi's box", drawn.length > 1 && drawn.some((line) => line.includes("$ git status --short")) && drawn.some((line) => line.includes("M auth.ts")), drawn);
status.setExpanded(false);

for (let width = 8; width <= 160; width++) {
  for (const run of [status, tests, restored]) {
    for (const line of run.render(width)) {
      if (visibleWidth(line) > width) failures.push(`width ${width}: ${visibleWidth(line)} columns: ${plain(line)}`);
      if (/\[[0-9;]*m/.test(plain(line))) failures.push(`width ${width}: a split style code`);
    }
  }
}

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});
for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ! and !! runs as one row with their exit and time; pi's box when expanded; widths 8-160`);
process.exit(failures.length ? 1 : 0);
