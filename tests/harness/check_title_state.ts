// Check the terminal title's run state (title-state.ts, fed by phase-line.ts) on a fake pi and a
// fake clock. The phase style is "off", so the title is the only frame owner the check can see.
// Titles go through pi-tui's ProcessTerminal.setTitle, as in pi; the check reads them off stdout.
//   - pi's own title, written after session_start as pi does, gives way to the mark at once.
//   - A title another extension sets stays: no mark over it, none at shutdown, until pi writes its own.
//   - Each state gives its mark: a spinner frame while a turn runs, ! while pi waits on a prompt or a
//     subagent asks, the spinner again after, > once the turn ends.
//   - The spinner steps every 250 ms and only then: ticks every 40 ms over 1 s set 4 titles.
//   - Under reduced and off motion the mark is a still `:`, nothing ticks and there is no owner.
//   - Motion changed mid-turn: off stills the mark at once, full starts the spinner at once.
//   - The user's turn has no owner. A renamed session shows its new name.
//   - Shutdown sets pi's own title once, and nothing after.
//   - With the "terminal title" patch off, the module sets no title at all.
//   - At 20 columns, with a session name holding escape codes and wide characters, the title fits
//     and holds no control character.
// Usage, from this folder: node --import ./register.mjs check_title_state.ts
import { ProcessTerminal, visibleWidth } from "@earendil-works/pi-tui";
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
// pi's terminal, without its constructor (it would take over stdin); its setTitle writes OSC 0 to stdout.
const terminal = Object.create(ProcessTerminal.prototype) as ProcessTerminal;
const stdoutWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
  const osc = /^\x1b\]0;([^]*)\x07$/.exec(String(chunk));
  if (!osc) return stdoutWrite(chunk, ...rest);
  titles.push(osc[1]);
  return true;
}) as typeof process.stdout.write;
const ui = { theme, setWidget: () => {}, setWorkingIndicator: () => {}, setWorkingMessage: () => {}, setTitle: (title: string) => terminal.setTitle(title) };
const ctx = { hasUI: true, ui, cwd: "/home/user/project-x", sessionManager: { getSessionName: () => sessionName } };
const send = (name: string, data: object = {}) => handlers.get(name)?.forEach((handler) => handler(data, ctx));
const asks = (count: number) => activity.forEach((listener) => listener({ asking: count }));

const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};
const last = () => titles.at(-1) ?? "";
const mark = () => last().split(" ")[1];
const spinnerAt = (ms: number) => TITLE_SPINNER[Math.floor(ms / 250) % TITLE_SPINNER.length];

/** Load the extensions and start a session, as pi does after each shutdown (quit, reload, a session switch). */
function startSession(): void {
  handlers.clear();
  activity.length = 0;
  registerPhaseLine(pi as never);
  registerTitleState(pi as never);
  send("session_start");
  applyPhaseSettings({ style: "off" });
}

// 1. Each state's mark, and the owners. pi writes its own title after the session_start handlers
// (interactive-mode.js rebindCurrentSession); the mark goes back on at once.
startSession();
terminal.setTitle("π - project-x");
expect(last() === "π > project-x", `after pi wrote its own title at start the title is ${JSON.stringify(last())}, want "π > project-x"`);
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

// 4. A renamed session shows its new name. pi writes its own title, then tells the extensions.
sessionName = "fix login";
terminal.setTitle("π - fix login - project-x");
send("session_info_changed", { name: sessionName });
expect(last() === "π > fix login", `renamed: ${JSON.stringify(last())}`);

// 4b. Another extension's title stays over turns, until pi writes its own.
ui.setTitle("build: running");
send("agent_start");
send("agent_settled", { aborted: false });
expect(last() === "build: running" && FRAMES.size === 0, `another extension's title was written over: ${JSON.stringify(last())}, ${FRAMES.size} owners`);
terminal.setTitle("π - fix login - project-x");
expect(last() === "π > fix login", `after pi wrote its own title again: ${JSON.stringify(last())}`);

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

// 5b. Motion changed mid-turn: off stills the spinner at once and leaves no owner; full brings it back.
send("agent_start");
setMotion("off");
expect(mark() === ":" && FRAMES.size === 0, `off mid-turn: mark ${mark()}, ${FRAMES.size} frame owners, want : and 0`);
setMotion("full");
expect(TITLE_SPINNER.includes(mark()) && FRAMES.size === 1, `full again mid-turn: mark ${mark()}, ${FRAMES.size} frame owners, want a spinner frame and 1`);
send("agent_settled", { aborted: false });
setMotion("reduced");
send("agent_start");
setMotion("full");
expect(TITLE_SPINNER.includes(mark()) && FRAMES.size === 1, `a turn begun under reduced, then full: mark ${mark()}, ${FRAMES.size} frame owners, want a spinner frame and 1`);
send("agent_settled", { aborted: false });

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

// 8. Shutdown leaves another extension's title as it is.
sessionName = undefined;
startSession();
ui.setTitle("theirs");
send("session_shutdown", { reason: "quit" });
expect(last() === "theirs", `shutdown wrote over another extension's title: ${JSON.stringify(last())}`);

// 9. With the "terminal title" patch off (PI_TATUI_SAFE=1), nothing sees who else writes the title:
// the module writes nothing, through a turn, a prompt, a rename and shutdown.
process.env.PI_TATUI_SAFE = "1";
const offAt = titles.length;
startSession();
terminal.setTitle("π - project-x");
send("agent_start");
send("ui_prompt_start", { kind: "confirm", title: "Allow rm?" });
send("ui_prompt_end", { kind: "confirm" });
for (let ms = 0; ms < 1_000; ms += 40) {
  clock += 40;
  tick();
}
send("agent_settled", { aborted: false });
ui.setTitle("theirs");
send("session_info_changed", { name: "renamed" });
send("agent_start");
send("agent_settled", { aborted: false });
send("session_shutdown", { reason: "quit" });
const offTitles = titles.slice(offAt);
expect(offTitles.join("|") === "π - project-x|theirs", `with the patch off the title was set to ${JSON.stringify(offTitles)}, want only pi's and the other extension's`);
expect(FRAMES.size === 0, `with the patch off: ${FRAMES.size} frame owners`);
delete process.env.PI_TATUI_SAFE;

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(
  failures.length
    ? `FAIL ${failures.length}`
    : "ok · title marks: spinner working, ! on a prompt or a question, > on your turn; back after pi's own title, none over another extension's; spinner steps every 250 ms (4 sets a second); reduced and off: still : and no owner; shutdown sets pi's title once; fits 20 columns with no control character",
);
process.exit(failures.length ? 1 : 0);
