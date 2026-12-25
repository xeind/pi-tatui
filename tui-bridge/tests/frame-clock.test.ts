import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { FRAME_MS, currentMotion, drawFrames, historyIsStill, onMotionChange, probeLine, runFrames, runsFrames, scrolledAway, setMotion, setScreenModeSource, setScreenSource, stopFrames } from "../frame-clock.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;

/** Stop `owners` when the test ends, failed or not: a live interval keeps the test process from exiting. */
const stopAfter = (t: TestContext, ...owners: object[]) => t.after(() => owners.forEach(stopFrames));

test("owners on the clock draw in the same tick, and the clock stops when the last one is done", async (t) => {
  const before = timers();
  const seen: [string, number][] = [];
  const a = {};
  const b = {};
  stopAfter(t, a, b);
  let framesOfA = 0;
  runFrames(a, (now) => (seen.push(["a", now]), ++framesOfA < 3));
  runFrames(b, (now) => (seen.push(["b", now]), true));
  assert.equal(timers(), before + 1, "two owners share one interval");
  await wait(FRAME_MS * 5);
  assert.equal(runsFrames(a), false, "an owner whose frame returns false is dropped");
  assert.equal(framesOfA, 3);
  // Every tick drew a and b with the same clock reading, so their redraws land in one render.
  const ticksOfA = seen.filter(([who]) => who === "a").map(([, now]) => now);
  for (const now of ticksOfA) assert.ok(seen.some(([who, at]) => who === "b" && at === now));
  stopFrames(b);
  assert.equal(timers(), before, "no interval is left once every owner stopped");
});

test("running an owner again replaces its frame; stopping one owner leaves the others", async (t) => {
  const before = timers();
  const a = {};
  const b = {};
  stopAfter(t, a, b);
  const drawn: string[] = [];
  runFrames(a, () => (drawn.push("old"), true));
  runFrames(a, () => (drawn.push("new"), true));
  runFrames(b, () => (drawn.push("b"), true));
  await wait(FRAME_MS * 2.5);
  assert.ok(!drawn.includes("old"));
  stopFrames(a);
  drawn.length = 0;
  await wait(FRAME_MS * 2.5);
  assert.ok(drawn.length > 0 && drawn.every((who) => who === "b"));
  stopFrames(b);
  assert.equal(timers(), before);
});

test("a frame that throws is dropped, the others still draw, and the error comes back", () => {
  const bad = {};
  const good = {};
  const later = {};
  const drawn: string[] = [];
  const frames = new Map<object, (now: number) => boolean>([
    [bad, () => {
      throw new Error("draw failed");
    }],
    [good, () => (drawn.push("good"), true)],
    [later, () => (drawn.push("later"), false)],
  ]);
  const errors = drawFrames(frames, 0);
  assert.deepEqual(drawn, ["good", "later"], "every other frame of the tick drew");
  assert.equal(errors.length, 1);
  assert.equal((errors[0] as Error).message, "draw failed");
  assert.deepEqual([...frames.keys()], [good], "the thrower and the finished frame are dropped");
});

test("a frame that stops another owner during the tick skips that owner", () => {
  const first = {};
  const second = {};
  const drawn: string[] = [];
  const frames = new Map<object, (now: number) => boolean>();
  frames.set(first, () => (drawn.push("first"), frames.delete(second), true));
  frames.set(second, () => (drawn.push("second"), true));
  drawFrames(frames, 0);
  assert.deepEqual(drawn, ["first"]);
});

test("two copies of the module share one clock", async (t) => {
  const copy = await import(`../frame-clock.ts?copy=${Date.now()}`);
  const before = timers();
  const a = {};
  const b = {};
  stopAfter(t, a, b);
  runFrames(a, () => true);
  copy.runFrames(b, () => true);
  assert.equal(timers(), before + 1);
  assert.equal(copy.runsFrames(a), true);
  stopFrames(a);
  copy.stopFrames(b);
  assert.equal(timers(), before);
});

test("importers of the old compact-tool-rows path share the clock", async (t) => {
  const old = await import("../../compact-tool-rows/frame-clock.ts");
  const owner = {};
  stopAfter(t, owner);
  old.runFrames(owner, () => true);
  assert.equal(runsFrames(owner), true);
  stopFrames(owner);
  assert.equal(old.runsFrames(owner), false);
});

test("a motion change draws every owner at the new motion at once, then tells the listeners", (t) => {
  const before = timers();
  const seen: string[] = [];
  const spinner = {};
  const wave = {};
  stopAfter(t, spinner, wave);
  t.after(() => setMotion("full"));
  // The spinner leaves the clock under off; the wave stays, still, until motion comes back.
  runFrames(spinner, () => (seen.push(`spinner ${currentMotion()}`), currentMotion() === "full"));
  runFrames(wave, () => (seen.push(`wave ${currentMotion()}`), true));
  const stop = onMotionChange(() => seen.push(`listener ${currentMotion()}`));
  setMotion("off");
  assert.deepEqual(seen, ["spinner off", "wave off", "listener off"]);
  assert.equal(runsFrames(spinner), false, "an owner that stops under off leaves the clock");
  assert.equal(timers(), before, "off runs no timer");
  seen.length = 0;
  setMotion("full");
  assert.deepEqual(seen, ["wave full", "listener full"]);
  assert.equal(timers(), before + 1);
  stop();
  stopFrames(wave);
  setMotion("reduced");
  setMotion("full");
  assert.deepEqual(seen, ["wave full", "listener full"], "a stopped listener hears nothing");
  assert.equal(timers(), before);
});

test("history stays still in regular mode alone, and the mode is read on each use", () => {
  let mode: string | undefined;
  setScreenModeSource(() => mode);
  assert.equal(historyIsStill(), false, "unknown mode: animate, as in fullscreen");
  mode = "regular";
  assert.equal(historyIsStill(), true);
  mode = "fullscreen";
  assert.equal(historyIsStill(), false);
});

test("a view holds still once its first line is above the window, in regular mode alone", () => {
  let mode: string | undefined = "regular";
  let screen: { lines: string[]; top: number } | undefined = { lines: ["old row\x1b[0m", "", "tree head\x1b[0m", "last"], top: 2 };
  setScreenModeSource(() => mode);
  setScreenSource(() => screen);
  assert.equal(scrolledAway("old row"), true, "above the window");
  assert.equal(scrolledAway("tree head"), false, "inside the window, found despite pi's reset codes");
  assert.equal(scrolledAway("never drawn"), true, "not on the screen: hold still");
  assert.equal(scrolledAway(undefined), true);
  screen.lines.push("old row");
  assert.equal(scrolledAway("old row"), false, "the newest match counts");
  screen = undefined;
  assert.equal(scrolledAway("tree head"), true, "pi's screen cannot be read: hold still");
  mode = "fullscreen";
  assert.equal(scrolledAway("old row"), false, "fullscreen redraws only the window");
  assert.equal(probeLine(["", "  ", " x"]), " x");
});
