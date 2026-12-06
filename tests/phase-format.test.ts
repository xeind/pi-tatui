import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_PHASE_SETTINGS,
  WAITING_RISE_MS,
  WAITING_SETTLE_MS,
  changeRuns,
  parsePhaseSettings,
  phaseFromStreamEvent,
  phaseVisual,
  borderState,
  shouldDrawPhase,
  stateToken,
  stateWave,
  toolWave,
  waitingAppearProgress,
} from "../compact-tool-rows/phase-format.ts";
import { WAVE_SHAPES, rowWave } from "../compact-tool-rows/wave-format.ts";
import { COMET_WAKE, EKG, STATE_CELLS, ekgGlow, shapeWave, stateGlyphs } from "../compact-tool-rows/state-waves.ts";
import { thinkingWave } from "../compact-tool-rows/breathing-waves.ts";

test("parsePhaseSettings reads phase.style (default swap) and reports bad entries without dropping defaults", () => {
  assert.deepEqual(DEFAULT_PHASE_SETTINGS, { style: "swap" });
  assert.deepEqual(parsePhaseSettings('{"phase":{"style":"off"}}'), { phase: { style: "off" }, problems: [] });
  assert.deepEqual(parsePhaseSettings('{"phase":{"style":"swap"}}'), { phase: { style: "swap" }, problems: [] });
  assert.deepEqual(parsePhaseSettings('{"phase":{"style":"glyphs"}}'), { phase: { style: "glyphs" }, problems: [] });
  assert.deepEqual(parsePhaseSettings('{"phase":{"style":"rail"}}'), { phase: { style: "rail" }, problems: [] });
  assert.deepEqual(parsePhaseSettings("{}"), { phase: DEFAULT_PHASE_SETTINGS, problems: [] });
  const bad = parsePhaseSettings('{"phase":{"style":"bounce","extra":1}}');
  assert.deepEqual(bad.phase, DEFAULT_PHASE_SETTINGS);
  assert.equal(bad.problems.length, 2);
});

test("shouldDrawPhase shows only waiting and aborted when style is off, and all active phases otherwise", () => {
  assert.equal(shouldDrawPhase("idle", "off"), false);
  assert.equal(shouldDrawPhase("idle", "swap"), false);
  assert.equal(shouldDrawPhase("idle", "glyphs"), false);
  assert.equal(shouldDrawPhase("idle", "rail"), false);
  for (const active of ["thinking", "writing", "tools"] as const) {
    assert.equal(shouldDrawPhase(active, "off"), false);
    assert.equal(shouldDrawPhase(active, "swap"), true);
    assert.equal(shouldDrawPhase(active, "glyphs"), true);
    assert.equal(shouldDrawPhase(active, "rail"), true);
  }
  for (const notice of ["waiting", "aborted"] as const) {
    assert.equal(shouldDrawPhase(notice, "off"), true);
    assert.equal(shouldDrawPhase(notice, "swap"), true);
    assert.equal(shouldDrawPhase(notice, "glyphs"), true);
    assert.equal(shouldDrawPhase(notice, "rail"), true);
  }
});

test("phaseVisual gives each phase its own glyph, theme token, and rail padding", () => {
  const t = phaseVisual("thinking", "glyphs", 0);
  const w = phaseVisual("writing", "glyphs", 0);
  const r = phaseVisual("tools", "glyphs", 0);
  const q = phaseVisual("waiting", "glyphs", 0);
  const a = phaseVisual("aborted", "glyphs", 0);
  assert.equal(t.glyph, "⋮");
  assert.equal(t.color, "accent");
  assert.equal(w.glyph, "▸");
  assert.equal(w.color, "accent");
  assert.equal(r.color, "accent");
  assert.equal(q.glyph, "▲");
  assert.equal(a.glyph, "■");
  // Swap mode (#8) omits the per-phase glyph and swaps the label directly.
  assert.equal(phaseVisual("thinking", "swap", 0).glyph, "");
  assert.equal(phaseVisual("writing", "swap", 0).glyph, "");
  assert.equal(phaseVisual("tools", "swap", 0).glyph, "");
  // Rail mode pads active phase labels to identical 8-char width for zero horizontal shift (#15).
  assert.equal(phaseVisual("thinking", "rail", 0).label.length, 8);
  assert.equal(phaseVisual("writing", "rail", 0).label.length, 8);
  assert.equal(phaseVisual("tools", "rail", 0).label.length, 8);
});

test("waitingAppearProgress rises smoothly from dim to white, then settles to rest (#11)", () => {
  assert.deepEqual(waitingAppearProgress(0), { stage: "rise", amount: 0 });
  const midRise = waitingAppearProgress(WAITING_RISE_MS / 2);
  assert.equal(midRise.stage, "rise");
  assert.ok(midRise.amount > 0.5 && midRise.amount < 1);
  const startSettle = waitingAppearProgress(WAITING_RISE_MS);
  assert.equal(startSettle.stage, "settle");
  assert.equal(startSettle.amount, 1);
  const midSettle = waitingAppearProgress(WAITING_RISE_MS + WAITING_SETTLE_MS / 2);
  assert.equal(midSettle.stage, "settle");
  assert.ok(midSettle.amount > 0 && midSettle.amount < 0.5);
  assert.deepEqual(waitingAppearProgress(WAITING_RISE_MS + WAITING_SETTLE_MS), { stage: "rest", amount: 0 });
});

test("phaseFromStreamEvent maps assistant stream events to phases", () => {
  assert.equal(phaseFromStreamEvent("thinking_delta"), "thinking");
  assert.equal(phaseFromStreamEvent("text_delta"), "writing");
  assert.equal(phaseFromStreamEvent("toolcall_start"), "tools");
  assert.equal(phaseFromStreamEvent("done"), undefined);
});

test("toolWave picks the wave the tool's running row draws", () => {
  assert.deepEqual(toolWave("read", { path: "a.ts" }), rowWave("file"));
  assert.deepEqual(toolWave("edit", { path: "a.ts" }), rowWave("edit"));
  assert.deepEqual(toolWave("web_explore", { query: "x" }), rowWave("web"));
  assert.deepEqual(toolWave("bash", { command: "npm test" }), rowWave("command", "test"));
  assert.deepEqual(toolWave("bash", { command: "git push origin main" }), rowWave("command", "push"));
  assert.deepEqual(toolWave("bash", { command: "cd repo &&\n  git commit -m x" }), rowWave("command", "commit"));
  assert.notEqual(toolWave("bash", { command: "npm test" }), undefined);
  // No wave of its own: the phase line falls back to the breathing strip.
  assert.equal(toolWave("bash", { command: "make" }), undefined);
  assert.equal(toolWave("bash", undefined), undefined);
});

test("borderState: thinking, writing and tools go on the border, a plan step takes their place, the rest keep a row", () => {
  assert.equal(borderState("thinking", undefined), "thinking");
  assert.equal(borderState("writing", undefined), "writing");
  assert.equal(borderState("tools", undefined), "tools");
  assert.equal(borderState("tools", "Fix the flaky retry test 2/4"), "plan");
  assert.equal(borderState("thinking", "Fix it 1/2"), "plan");
  for (const phase of ["waiting", "aborted", "idle"] as const) assert.equal(borderState(phase, "Fix it 1/2"), undefined);
});

test("stateToken gives each state its colour, thinking by pi's level", () => {
  assert.equal(stateToken("thinking", "medium"), "thinkingMedium");
  assert.equal(stateToken("thinking", "xhigh"), "thinkingXhigh");
  assert.equal(stateToken("writing", "medium"), "text");
  assert.equal(stateToken("tools", "medium"), "mdLink");
  assert.equal(stateToken("plan", "medium"), "accent");
});

test("stateWave: the level's strip, the running tool's row wave or comet, comet wake, ribbon", () => {
  const name = (index: number) => WAVE_SHAPES[index].name;
  assert.equal(stateWave("thinking", "high", undefined), thinkingWave("high"));
  assert.equal(stateWave("thinking", "off", undefined).name, "medium");
  assert.equal(stateWave("writing", "medium", undefined), COMET_WAKE);
  assert.equal(stateWave("plan", "medium", undefined).name, "ribbon");
  assert.equal(stateWave("tools", "medium", undefined).name, "comet");
  const test = toolWave("bash", { command: "npm test" });
  assert.equal(stateWave("tools", "medium", test).name, test && name(test.shape));
});

test("state waves: 6 cells, and no cell changes more than 4 times a second", () => {
  for (const wave of [COMET_WAKE, EKG, shapeWave(0), shapeWave(2, true), shapeWave(3)]) {
    let last: string[] | undefined;
    const changes = new Array(STATE_CELLS).fill(0);
    for (let ms = 0; ms < 4_000; ms += 10) {
      const glyphs = stateGlyphs(wave, ms / 1000).map(({ glyph }) => glyph);
      assert.equal(glyphs.length, STATE_CELLS);
      glyphs.forEach((glyph, i) => last && glyph !== last[i] && changes[i]++);
      last = glyphs;
    }
    for (const count of changes) assert.ok(count <= 16, `${wave.name}: a cell changed ${count} times in 4 s`);
  }
});

test("comet wake: a floor before the crest, then a crest two dots high with a wake behind it", () => {
  const bottom = 1 << 3;
  assert.deepEqual(COMET_WAKE.draw(0, 12), new Array(12).fill(bottom));
  // At 0.16 s the head is on column 0: its top two rows; column 1 is fading in at one dot.
  const columns = COMET_WAKE.draw(0.16, 12);
  assert.equal(columns[0], (1 << 0) | (1 << 1));
  assert.equal(columns[1], 1 << 2);
  assert.equal(columns[5], bottom);
});

test("ekg: the trace stays still and the light sweeps", () => {
  const trace = stateGlyphs(EKG, 0).map(({ glyph }) => glyph).join("");
  for (const t of [0.3, 0.9, 1.5]) assert.equal(stateGlyphs(EKG, t).map(({ glyph }) => glyph).join(""), trace);
  const brightest = (t: number) => ekgGlow(t, 12).indexOf(Math.max(...ekgGlow(t, 12)));
  assert.ok(brightest(0.9) > brightest(0), "the light moves right");
  for (const { level } of stateGlyphs(EKG, 0.4)) assert.ok(level > 0 && level <= 1);
});

test("changeRuns eases whole changed words in a label, and still words keep still", () => {
  assert.deepEqual(changeRuns("Writing", "Running tools", "word"), [
    { text: "Running", changed: true },
    { text: " ", changed: false },
    { text: "tools", changed: true },
  ]);
  // Writing shares its "i" with Thinking at the same place; the word still eases whole.
  assert.deepEqual(changeRuns("Thinking", "Writing", "word"), [{ text: "Writing", changed: true }]);
  assert.deepEqual(changeRuns("Waiting for you", "Waiting for git", "word"), [
    { text: "Waiting for ", changed: false },
    { text: "git", changed: true },
  ]);
});

test("changeRuns eases only the changed characters of a reason", () => {
  assert.deepEqual(changeRuns("· asked a question", "· Allow git push?", "character"), [
    { text: "· ", changed: false },
    { text: "Allow", changed: true },
    { text: " ", changed: false },
    { text: "git push?", changed: true },
  ]);
  assert.deepEqual(changeRuns("· Run npm test?", "· Run npm build?", "character"), [
    { text: "· Run npm ", changed: false },
    { text: "build?", changed: true },
  ]);
});

test("changeRuns: all new without a before, all still without a change, and the text is kept whole", () => {
  assert.deepEqual(changeRuns(undefined, "Thinking", "word"), [{ text: "Thinking", changed: true }]);
  assert.deepEqual(changeRuns("Thinking", "Thinking", "word"), [{ text: "Thinking", changed: false }]);
  assert.deepEqual(changeRuns("x", "", "character"), []);
  for (const [before, after] of [["· 読み込み 📦", "· 読み書き 🎉 done"], ["Tools   ", "Writing "], ["été", "été"]]) {
    for (const unit of ["word", "character"] as const) assert.equal(changeRuns(before, after, unit).map((run) => run.text).join(""), after);
  }
});
