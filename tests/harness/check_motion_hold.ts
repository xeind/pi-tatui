// The frame clock slows or holds while nobody sees the motion (frame-clock.ts holdState, fed by the
// "screen fx" patch in screen-fx.ts), on pi's real TuiAltScreen and its real input path:
//   - a pi overlay over part of the transcript leaves the clock running;
//   - an overlay over the whole transcript, then a focus out (CSI O), gives 0 frames to an owner on
//     the clock and no clock timer at all; toasts, which draw above the overlay, still move;
//   - focus in and the overlay closed, the next frame draws at the true time: the elapsed time it
//     shows counts the whole hold;
//   - focus lost alone slows the clock: owners draw about once a second, loops hold at 0, and
//     transitions land at once; a moving layer keeps its own 40 ms frames;
//   - a terminal that sends CSI O and never CSI I: a key or a pointer move there ends the slowdown;
//   - "holdWhenHidden": false means no hold and no slowdown;
//   - the patch taken off leaves the clock running.
// Usage, from this folder: node --import ./register.mjs check_motion_hold.ts
import { Container, Text, TuiAltScreen } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { FRAME_MS, REDUCED_FRAME_MS, holdState, landsAtOnce, loopMs, runFrames, runsFrames, setHoldWhenHidden, stopFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { installScreenFx } = await import("../../compact-tool-rows/chat-animation/screen-fx.ts");
const { attachScreenLayers, screenLayer } = await import("../../compact-tool-rows/chat-animation/screen-layer.ts");
const { toast } = await import("../../draw.ts");
const { clearToasts } = await import("../../compact-tool-rows/toasts.ts");

// Date.now is a fake clock the check moves; the clock's timer is a real one, so its ticks are real.
let clock = 1_000_000_000_000;
Date.now = () => clock;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const frameClock = (globalThis as Record<symbol, { timer: unknown; timerMs?: number }>)[Symbol.for("pi-animations.frame-clock")];
const failures: string[] = [];
const fail = (why: string) => failures.push(why);
const state = () => {
  const hold = holdState();
  return hold.state === "running" ? "running" : `${hold.state}: ${hold.cause}`;
};

const fx = installScreenFx();
if (!fx) {
  console.log("FAIL the screen fx patch did not install");
  process.exit(1);
}
let layerRenders = 0;
attachScreenLayers({ requestRender: () => layerRenders++, theme });

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 30, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const interactive = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive`;
const { createChatViewport } = await import(`${interactive}/chat-viewport.js`);
const document = new Container();
for (let i = 0; i < 60; i++) document.addChild(new Text(`transcript row ${i}`, 1, 0));
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
dock.editor.addChild(new Text("editor", 1, 0));
const viewport = createChatViewport({ document, ...dock, scrollbar: "auto" });
const full = new Screen(terminal, false);
for (const component of [document, ...Object.values(dock)]) full.addChild(component);
full.setLayoutRoot(viewport.root);
full.start();
full.draw();
const handleTerminalInput: (this: Screen, data: string) => void = Reflect.get(full, "handleTerminalInput");
const input = (data: string) => handleTerminalInput.call(full, data);
/** An overlay `rows` tall over the whole width, from the top. */
const cover = (rows: number) => {
  const box = { render: (width: number) => Array.from({ length: rows }, () => "#".repeat(width)), invalidate() {} };
  const handle = full.showOverlay(box, { width: "100%", anchor: "top-left", maxHeight: rows });
  full.draw();
  return handle;
};

// A running bash row's timer, as an owner on the clock: each frame draws the elapsed time.
const startedAt = clock;
const row = {};
const drawn: number[] = [];
runFrames(row, (now) => (drawn.push(now - startedAt), true));
await wait(FRAME_MS * 4);
if (drawn.length === 0) fail("the row drew no frame before any hold");
if (state() !== "running") fail(`before any overlay or focus report the clock is ${state()}`);

// An overlay over part of the transcript: the rest still shows, so nothing holds.
{
  const handle = cover(5);
  if (state() !== "running") fail(`an overlay over 5 of the transcript's rows gave ${state()}`);
  handle.hide();
  full.draw();
}

// An overlay over the whole transcript, then focus lost: 0 frames, no timer. A toast still moves.
{
  const handle = cover(30);
  input("\x1b[O");
  if (state() !== "held: overlay covers the transcript") fail(`an overlay over the whole screen, then CSI O, gave ${state()}`);
  const before = drawn.length;
  await wait(FRAME_MS * 6);
  if (drawn.length !== before) fail(`held, the row drew ${drawn.length - before} frames, want 0`);
  if (frameClock.timer !== undefined) fail(`held with no layer moving, the clock still has a timer (every ${frameClock.timerMs} ms)`);
  layerRenders = 0;
  toast({ title: "build", text: "done" });
  await wait(FRAME_MS * 6);
  if (layerRenders === 0) fail("held, a toast sliding in above the overlay asked for no render");
  if (drawn.length !== before) fail(`held with a toast moving, the row drew ${drawn.length - before} frames, want 0`);
  clearToasts();
  // Ten seconds pass under the overlay. Focus comes back, the overlay closes: one frame at the true time.
  clock += 10_000;
  input("\x1b[I");
  handle.hide();
  full.draw();
  if (state() !== "running") fail(`focus in and the overlay closed gave ${state()}`);
  await wait(FRAME_MS * 3);
  const caught = drawn[before];
  if (caught === undefined) fail("after the hold the row drew no frame");
  else if (caught !== clock - startedAt) fail(`the first frame after the hold shows ${caught} ms elapsed, want ${clock - startedAt}`);
}

// Focus lost alone slows the clock: a frame about once a second, loops still, transitions at once.
{
  input("\x1b[O");
  if (state() !== "slowed: focus lost") fail(`CSI O gave ${state()}`);
  if (frameClock.timerMs !== REDUCED_FRAME_MS) fail(`slowed, the clock ticks every ${frameClock.timerMs} ms, want ${REDUCED_FRAME_MS}`);
  if (loopMs(5_000) !== 0 || !landsAtOnce()) fail("slowed, waves still move or transitions still glide");
  // A layer that moves for good keeps the timer at FRAME_MS; the row still draws only when a second has passed.
  const spinner = screenLayer({ anchor: { at: "top-right", columns: 3, rows: 1 }, movesUntil: Infinity, draw: (stage) => void stage.layer().put(0, 0, "*") });
  if (frameClock.timerMs !== FRAME_MS) fail(`slowed with a layer moving, the clock ticks every ${frameClock.timerMs} ms, want ${FRAME_MS}`);
  clock += REDUCED_FRAME_MS;
  await wait(FRAME_MS * 3);
  const before = drawn.length;
  await wait(FRAME_MS * 6);
  if (drawn.length !== before) fail(`slowed, the row drew ${drawn.length - before} frames within one second of the clock`);
  clock += REDUCED_FRAME_MS;
  await wait(FRAME_MS * 3);
  if (drawn.length - before !== 1) fail(`slowed, a second later the row drew ${drawn.length - before} frames, want 1`);
  spinner.remove();
}

// CSI O and never CSI I: a key there, or a pointer move there, ends it.
{
  input("a");
  if (state() !== "running") fail(`CSI O then a key gave ${state()}`);
  input("\x1b[O");
  input("\x1b[<35;10;10M");
  if (state() !== "running") fail(`CSI O then a pointer move gave ${state()}`);
  if (loopMs(5_000) !== 5_000) fail("after focus came back, loops still hold");
}

// The setting off: an overlay over everything and focus lost change nothing.
{
  setHoldWhenHidden(false);
  const handle = cover(30);
  input("\x1b[O");
  if (state() !== "running") fail(`"holdWhenHidden": false, overlay and CSI O gave ${state()}`);
  const before = drawn.length;
  await wait(FRAME_MS * 4);
  if (drawn.length === before) fail(`"holdWhenHidden": false, the row drew no frame under the overlay`);
  setHoldWhenHidden(true);
  if (state() !== "held: overlay covers the transcript") fail(`setting it back on gave ${state()}`);
  // The patch taken off: nothing feeds the hold any more, so it lets go.
  fx.restore();
  if (state() !== "running") fail(`with the patch off the clock is ${state()}`);
  handle.hide();
}

stopFrames(row);
if (runsFrames(row) || frameClock.timer !== undefined) fail("the clock kept a timer after its last owner stopped");
full.stop();

if (failures.length) {
  for (const why of failures) console.log(`FAIL ${why}`);
  process.exit(1);
}
console.log("ok · motion hold: overlay over the transcript holds (0 frames, no timer), toasts move, catch-up at the true time, focus lost slows to 1 s, stuck CSI O ends on input, setting off and patch off hold nothing");
process.exit(0);
