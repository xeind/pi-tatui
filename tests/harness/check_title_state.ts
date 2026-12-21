// Check the terminal title's run state (title-state.ts, fed by phase-line.ts) on a fake pi and a
// fake clock. The phase style is "off", so the title is the only frame owner the check can see.
//   - Each state gives its mark: a spinner frame while a turn runs, ! while pi waits on a prompt or a
//     subagent asks, the spinner again after, > once the turn ends.
//   - The spinner steps every 250 ms and only then: ticks every 40 ms over 1 s set 4 titles.
//   - Under reduced and off motion the mark is a still `:`, nothing ticks and there is no owner.
//   - The user's turn has no owner. A renamed session shows its new name.
//   - Shutdown sets pi's own title once, and nothing after.
//   - At 20 columns, with a session name holding escape codes and wide characters, the title fits
//     and holds no control character.
// Usage, from this folder: node --import ./register.mjs check_title_state.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { drawFrames, setMotion } from "../../compact-tool-rows/frame-clock.ts";
import { applyPhaseSettings, registerPhaseLine } from "../../compact-tool-rows/phase-line.ts";
import { registerTitleState } from "../../compact-tool-rows/title-state.ts";
import { TITLE_SPINNER } from "../../compact-tool-rows/title-format.ts";
import { PI_THEME } from "./pi-release.mjs";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 3_000_000;
Date.now = () => clock;
const FRAMES = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(FRAMES, Date.now());

type Handler = (event: unknown, ctx: unknown) => void;
const handlers = new Map<string, Handler[]>();
const activity: ((data: unknown) => void)[] = [];
const titles: string[] = [];
let sessionName: string | undefined;
const pi = {
  on: (name: string, handler: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
  events: { on: (_name: string, listener: (data: unknown) => void) => (activity.push(listener), () => {}) },
  getThinkingLevel: () => "medium",
};
const ui = { theme, setWidget: () => {}, setWorkingIndicator: () => {}, setWorkingMessage: () => {}, setTitle: (title: string) => titles.push(title) };
const ctx = { hasUI: true, ui, cwd: "/home/user/project-x", sessionManager: { getSessionName: () => sessionName } };
registerPhaseLine(pi as never);
registerTitleState(pi as never);
const send = (name: string, data: object = {}) => handlers.get(name)?.forEach((handler) => handler(data, ctx));
const asks = (count: number) => activity.forEach((listener) => listener({ asking: count }));

const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};
const last = () => titles.at(-1) ?? "";
const mark = () => last().split(" ")[1];
const spinnerAt = (ms: number) => TITLE_SPINNER[Math.floor(ms / 250) % TITLE_SPINNER.length];

function startSession(): void {
  send("session_start");
  applyPhaseSettings({ style: "off" });
}

// 1. Each state's mark, and the owners.
startSession();
expect(last() === "π > project-x", `at start the title is ${JSON.stringify(last())}, want "π > project-x"`);
expect(FRAMES.size === 0, `${FRAMES.size} frame owners on the user's turn`);
send("agent_start");
expect(mark() === spinnerAt(clock), `working: mark ${mark()}, want ${spinnerAt(clock)}`);
expect(FRAMES.size === 1, `working: ${FRAMES.size} frame owners, want 1`);
send("ui_prompt_start", { kind: "confirm", title: "Allow rm?" });
expect(mark() === "!", `waiting on a prompt: mark ${mark()}`);
expect(FRAMES.size === 0, `waiting: ${FRAMES.size} frame owners`);
send("ui_prompt_end", { kind: "confirm" });
expect(mark() === spinnerAt(clock), `after the prompt: mark ${mark()}`);
asks(1);
expect(mark() === "!", `a subagent asks: mark ${mark()}`);
asks(0);
expect(mark() === spinnerAt(clock), `the subagent answered: mark ${mark()}`);

// 2. The spinner steps every 250 ms, and only then.
const base = Math.ceil(clock / 250) * 250;
clock = base;
tick();
const before = titles.length;
for (let ms = 40; ms <= 1_000; ms += 40) {
  clock = base + ms;
  tick();
  expect(mark() === spinnerAt(clock), `spinner at ${ms} ms: ${mark()}, want ${spinnerAt(clock)}`);
}
expect(titles.length - before === 4, `${titles.length - before} titles set in 1 s of ticks, want 4`);

// 3. The turn ends: >, no owner, even with a question still open across the end.
send("agent_settled", { aborted: false });
expect(mark() === ">" && FRAMES.size === 0, `the turn ended: mark ${mark()}, ${FRAMES.size} frame owners`);
asks(1);
expect(mark() === "!", `a subagent asks on the user's turn: mark ${mark()}`);
asks(0);
expect(mark() === ">", `the question was answered on the user's turn: mark ${mark()}`);

// 4. A renamed session shows its new name.
sessionName = "fix login";
send("session_info_changed", { name: sessionName });
expect(last() === "π > fix login", `renamed: ${JSON.stringify(last())}`);

// 5. Reduced and off: a still `:` and no owner.
for (const motion of ["reduced", "off"] as const) {
  setMotion(motion);
  send("agent_start");
  const set = titles.length;
  for (let ms = 0; ms < 3_000; ms += 40) {
    clock += 40;
    tick();
  }
  expect(mark() === ":", `${motion}: mark ${mark()}, want :`);
  expect(FRAMES.size === 0, `${motion}: ${FRAMES.size} frame owners, want 0`);
  expect(titles.length === set, `${motion}: ${titles.length - set} titles set while it should hold still`);
  send("agent_settled", { aborted: false });
}
setMotion("full");

// 6. Shutdown mid-turn sets pi's own title once; nothing after.
send("agent_start");
const shutdownAt = titles.length;
send("session_shutdown", { reason: "quit" });
expect(titles.length - shutdownAt === 1 && last() === "π - fix login - project-x", `shutdown set ${JSON.stringify(titles.slice(shutdownAt))}, want ["π - fix login - project-x"]`);
expect(FRAMES.size === 0, `${FRAMES.size} frame owners after shutdown`);
for (let ms = 0; ms < 1_000; ms += 40) {
  clock += 40;
  tick();
}
expect(titles.length - shutdownAt === 1, "a title was set after shutdown");

// 7. Fits 20 columns, no control characters, whatever the session's name holds.
Object.defineProperty(process.stdout, "columns", { value: 20, configurable: true });
sessionName = "\x1b]0;owned\x07 日本語のセッション名 \x1b[31mred\x1b[0m and more";
startSession();
send("agent_start");
expect(visibleWidth(last()) <= 20, `at 20 columns the title is ${visibleWidth(last())} wide: ${JSON.stringify(last())}`);
expect(!/[\u0000-\u001f\u007f-\u009f]/.test(last()), `the title holds a control character: ${JSON.stringify(last())}`);
send("session_shutdown", { reason: "quit" });
expect(!/[\u0000-\u001f\u007f-\u009f]/.test(last()), `pi's own title holds a control character: ${JSON.stringify(last())}`);

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(
  failures.length
    ? `FAIL ${failures.length}`
    : "ok · title marks: spinner working, ! on a prompt or a question, > on your turn; spinner steps every 250 ms (4 sets a second); reduced and off: still : and no owner; shutdown sets pi's title once; fits 20 columns with no control character",
);
process.exit(failures.length ? 1 : 0);
