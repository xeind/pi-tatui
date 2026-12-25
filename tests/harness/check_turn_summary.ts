// The turn summary at a prompt's right edge (card turn-summary-on-message), through pi's real
// UserMessageComponent and pi-tatui's wrapper, on a fake clock:
//   - a prompt the user just sent counts its turn's top-level tool calls and time while it runs
//     ("⋯ 3 tools · 12s"), then holds the totals once the agent settles ("3 tools · 12s");
//   - nested tool calls (a subagent's) are not counted; a prompt from history has no summary;
//   - a follow-up that waited while another turn ran counts its own turn once it is delivered;
//   - only the first row carries it; in regular mode, where history must stay still, there is none;
//   - every row fits widths 8-160 and keeps its style codes whole.
// Usage, from this folder: node --import ./register.mjs check_turn_summary.ts
import { UserMessageComponent, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { TruncatedText, visibleWidth } from "@earendil-works/pi-tui";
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
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, {}));
let mode = "fullscreen";
const ui = {
  theme,
  notify: () => {},
  onTerminalInput: () => () => {},
  // pi calls a widget's factory with its TUI: the prompt bar reads the screen mode from it.
  setWidget: (_key: string, factory?: (tui: object) => unknown) => factory?.({ get mode() { return mode; }, requestRender: () => {} }),
};
userMessageBar(pi as never);
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

const ONE = "fix the flaky retry test in auth.spec.ts";
const THREE = "the retry test fails about one run in five on CI but never locally; find out why, fix the cause rather than the timeout, and run the suite three times to show it holds";
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
/** A prompt the user sends now: the input event, then pi draws its message. */
function send(text: string): UserMessageComponent {
  emit("input");
  const message = new UserMessageComponent(text, getMarkdownTheme(), 1);
  message.render(100);
  return message;
}
const rows = (message: UserMessageComponent, width = 100) => [...message.render(width)].map(plain);
/** Whether `text` is drawn in `color`: its code comes right before the text, past other codes only. */
const inColor = (line: string, color: unknown, text: string) => {
  const code = theme.style("\0", { fg: color }).split("\0")[0].replace(/[[\]\\^$.|?*+()]/g, "\\$&");
  return new RegExp(`${code}(?:\\x1b\\[[0-9;:]*m)*${text}`).test(line);
};
const failures: string[] = [];
const expect = (what: string, ok: boolean, got: unknown) => ok || failures.push(`${what}: ${JSON.stringify(got)}`);

// A turn: three tool calls of its own and one of a subagent's, twelve seconds.
let prompt = send(ONE);
for (const id of ["a", "b", "c"]) emit("tool_execution_start", { toolCallId: id });
emit("tool_execution_start", { toolCallId: "a/1", parentToolCallId: "a" });
clock += 12_000;
let shown = rows(prompt);
expect("running summary", shown[0].trimEnd().endsWith("⋯ 3 tools · 12s"), shown);
expect("running summary in the accent colour", inColor(prompt.render(100)[0], theme.colors.accent, "⋯"), prompt.render(100)[0]);
emit("agent_settled");
clock += 30_000;
shown = rows(prompt);
expect("totals after the turn", shown[0].trimEnd().endsWith("3 tools · 12s") && !shown[0].includes("⋯"), shown);
expect("totals in the dim colour", inColor(prompt.render(100)[0], theme.colors.dim, "3 tools"), prompt.render(100)[0]);

// A three-line prompt: the summary on its first row only.
const long = send(THREE);
emit("tool_execution_start", { toolCallId: "d" });
clock += 4_500;
shown = rows(long, 80);
expect("three rows", shown.length === 3, shown);
expect("summary on the first row", shown[0].trimEnd().endsWith("⋯ 1 tool · 4.5s"), shown[0]);
expect("no summary below it", !shown.slice(1).some((row) => row.includes("⋯") || row.includes("tool")), shown.slice(1));
for (let width = 8; width <= 160; width++) {
  for (const line of long.render(width)) {
    if (visibleWidth(line) > width) failures.push(`width ${width}: ${visibleWidth(line)} columns`);
    if (/\[[0-9;]*m/.test(plain(line))) failures.push(`width ${width}: a split style code`);
  }
}
emit("agent_settled");

// A prompt from history (drawn without being sent) has no summary.
const old = new UserMessageComponent(ONE, getMarkdownTheme(), 1);
shown = rows(old);
expect("history has no summary", !shown[0].includes("⋯") && !shown[0].includes("tool"), shown);

// A follow-up that waited longer than the send window is the prompt just sent once pi delivers it, Markdown or not.
for (const text of ["then run the tests", "then run `npm test`", "make it **bold**", "read __init__ first", `open https://example.com/${"path/".repeat(30)}`]) {
  emit("input");
  const waiting = new TruncatedText(theme.fg("dim", `Follow-up: ${text}`), 1, 0);
  for (let i = 0; i < 6; i++) {
    waiting.render(100);
    clock += 500;
  }
  const delivered = new UserMessageComponent(text, getMarkdownTheme(), 1);
  delivered.render(100);
  clock += 2_000;
  shown = rows(delivered);
  expect(`a delivered follow-up counts its turn (${text.slice(0, 24)})`, shown[0].trimEnd().endsWith("⋯ 2.0s"), shown[0]);
  emit("agent_settled");
  clock += 5_000;
}

// Regular mode: history must stay still, so the prompt row never changes after it is drawn.
mode = "regular";
const still = send(ONE);
emit("tool_execution_start", { toolCallId: "e" });
clock += 3_000;
shown = rows(still);
expect("regular mode has no summary", !shown[0].includes("⋯") && !shown[0].includes("tool"), shown);
emit("agent_settled");

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});
for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · a sent prompt counts its turn and holds the totals; history and regular mode stay as they were; widths 8-160`);
process.exit(failures.length ? 1 : 0);
