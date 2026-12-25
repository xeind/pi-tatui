import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_PROGRESS_CELLS,
  PIP_PULSE_MS,
  DONE_MARK,
  activityText,
  currentStep,
  earlierText,
  listedStepLimit,
  needsFrames,
  parsePlanSettings,
  planFinished,
  planFromBranch,
  planProgress,
  planResultText,
  planRows,
  progressCells,
  progressText,
  revisionDelta,
  revisionText,
  stepDuration,
  trackSteps,
  workingText,
  type PlanStep,
} from "../compact-tool-rows/plan-format.ts";

const STATUS_LETTERS = { d: "done", i: "in_progress", p: "pending", f: "failed", s: "skipped" } as const;

const steps = (statuses: string): PlanStep[] =>
  [...statuses].map((letter, index) => ({ title: `step ${index + 1}`, status: STATUS_LETTERS[letter as keyof typeof STATUS_LETTERS] }));

const glyphs = (statuses: string, kind: "pips" | "wave", now = 0, room = 80) =>
  progressCells(steps(statuses), kind, now, room)
    ?.map((cell) => cell.glyph)
    .join(kind === "pips" ? " " : "");

test("progress counts finished steps and names the step in hand", () => {
  assert.deepEqual(planProgress(steps("dipp")), { done: 1, failed: 0, skipped: 0, finished: 1, total: 4, current: "step 2" });
  assert.deepEqual(planProgress(steps("dpp")), { done: 1, failed: 0, skipped: 0, finished: 1, total: 3, current: "step 2" });
  assert.deepEqual(planProgress(steps("dd")), { done: 2, failed: 0, skipped: 0, finished: 2, total: 2, current: undefined });
  assert.deepEqual(planProgress([]), { done: 0, failed: 0, skipped: 0, finished: 0, total: 0, current: undefined });
});

test("a failed or skipped step is finished but not done, and the count says so", () => {
  const progress = planProgress(steps("dfsi"));
  assert.equal(progress.finished, 3);
  assert.equal(progress.done, 1);
  assert.equal(progressText(progress), "3/4 steps · 1 failed · 1 skipped");
  assert.equal(progressText(planProgress(steps("ddi"))), "2/3 steps");
  assert.equal(planFinished(steps("dfs")), true);
  assert.equal(planFinished(steps("dfi")), false);
  assert.equal(planFinished([]), false);
});

test("the tool result tells the model what failed or was skipped", () => {
  assert.equal(planResultText(steps("dipp")), "Plan updated: 1/4 steps done.");
  assert.equal(planResultText(steps("dfsi")), "Plan updated: 1/4 steps done, 1 failed, 1 skipped.");
  assert.equal(planResultText([]), "Plan removed.");
});

test("a plan from an old session, with only the old statuses, still counts", () => {
  const old = [{ title: "a", status: "done" }, { title: "b", status: "in_progress" }] as PlanStep[];
  assert.equal(progressText(planProgress(old)), "1/2 steps");
  assert.deepEqual(planRows(old), [{ kind: "step", index: 0 }, { kind: "step", index: 1 }]);
});

test("settings pick the progress strip; a wrong entry keeps the default and is reported", () => {
  assert.deepEqual(parsePlanSettings("{}"), { plan: { progress: "pips", header: false, window: false, list: "line" }, problems: [] });
  assert.deepEqual(parsePlanSettings('{"plan":{"progress":"wave"}}'), { plan: { progress: "wave", header: false, window: false, list: "line" }, problems: [] });
  assert.deepEqual(parsePlanSettings('{"plan":{"progress":"bar","speed":2}}'), {
    plan: { progress: "pips", header: false, window: false, list: "line" },
    problems: ['"plan.progress" must be one of "pips", "wave", "cell", "none"', '"plan.speed" is not a setting'],
  });
  assert.deepEqual(parsePlanSettings('{"plan":[]}').problems, ['"plan" must be an object']);
  assert.deepEqual(parsePlanSettings("not json"), { plan: { progress: "pips", header: false, window: false, list: "line" }, problems: [] });
});

test("pips: a bar per done step, an arrow for the active one, a dot per pending one, none touching", () => {
  assert.equal(glyphs("ddipp", "pips"), "━ ━ ▸ · ·");
  assert.equal(glyphs("dfsip", "pips"), "━ ✗ ─ ▸ ·");
  const pulse = (now: number) => progressCells(steps("ip"), "pips", now, 80)![0].level;
  assert.ok(pulse(PIP_PULSE_MS / 4) > 0.99);
  assert.ok(pulse((PIP_PULSE_MS * 3) / 4) < 0.01);
});

test("wave: done cells are solid, pending cells flat, the active cell moves and never looks flat or full", () => {
  const frames = new Set<string>();
  for (let now = 0; now < 1400; now += 40) {
    const strip = glyphs("dip", "wave", now)!;
    assert.equal(strip[0], "⣿");
    assert.equal(strip[2], "⣀");
    assert.notEqual(strip[1], "⣀");
    assert.notEqual(strip[1], "⣿");
    frames.add(strip[1]);
  }
  assert.ok(frames.size > 2);
  assert.equal(glyphs("fs", "wave"), "✗⠒");
});

test("cell: one braille cell fills from the bottom with the finished steps, and the next dot blinks while a step runs", () => {
  const cell = (statuses: string, now = 0) => progressCells(steps(statuses), "cell", now, 80);
  assert.equal(parsePlanSettings('{"plan":{"progress":"cell"}}').plan.progress, "cell");
  assert.deepEqual(cell("pppp"), [{ glyph: "⠀", state: "pending", level: 0 }]);
  assert.deepEqual(cell("ddpp"), [{ glyph: "⣤", state: "done", level: 0 }]);
  assert.deepEqual(cell("dfsd"), [{ glyph: "⣿", state: "done", level: 0 }], "failed and skipped steps count, as in N/M steps");
  assert.equal(cell("dipp", 0)?.[0].glyph, "⣄", "the next dot is on in the first half of the pulse");
  assert.equal(cell("dipp", PIP_PULSE_MS / 2)?.[0].glyph, "⣀", "and off in the second");
  // A single finished step of many still shows; a plan one step short of done is never full.
  assert.equal(cell("d" + "p".repeat(19))?.[0].glyph, "⡀");
  assert.equal(cell("d".repeat(19) + "p")?.[0].glyph, "⣷");
  assert.equal(cell("d".repeat(40))?.[0].glyph, "⣿", "no step limit: it is one cell");
  assert.equal(progressCells(steps("dp"), "cell", 0, 0), undefined);
});

test("too many steps, or too little room, leaves the count alone", () => {
  assert.equal(progressCells(steps("p".repeat(MAX_PROGRESS_CELLS + 1)), "pips", 0, 200), undefined);
  assert.equal(progressCells(steps("ddipp"), "pips", 0, 8), undefined);
  assert.equal(progressCells(steps("ddipp"), "pips", 0, 9)?.length, 5);
  assert.equal(progressCells(steps("ddipp"), "wave", 0, 5)?.length, 5);
  assert.equal(progressCells(steps("ddipp"), "none", 0, 80), undefined);
});

test("the one-line plan names the step in hand and its place", () => {
  assert.deepEqual(currentStep(steps("ddfddddip")), {
    index: 7,
    place: "8/9",
    step: { title: "step 8", status: "in_progress" },
    next: { title: "step 9", status: "pending" },
  });
  assert.equal(currentStep(steps("dpp"))?.place, "2/3", "between steps, the next pending one");
  assert.equal(currentStep(steps("dfs")), undefined);
});

test("the one-line plan names the next open step after the one in hand, if any", () => {
  assert.equal(currentStep(steps("dpp"))?.next?.title, "step 3");
  assert.equal(currentStep(steps("idsp"))?.next?.title, "step 4", "finished steps are passed over");
  assert.equal(currentStep(steps("ddi"))?.next, undefined);
});

test("a changed step total is a revision; a new, removed or same-sized plan is not", () => {
  assert.equal(revisionDelta(4, 6), 2);
  assert.equal(revisionDelta(6, 5), -1);
  assert.equal(revisionDelta(0, 4), undefined);
  assert.equal(revisionDelta(4, 0), undefined);
  assert.equal(revisionDelta(4, 4), undefined);
  assert.deepEqual([revisionText(2), revisionText(1), revisionText(-1), revisionText(-3)], ["+2 steps", "+1 step", "-1 step", "-3 steps"]);
});

test("the working line names the step in hand, its place, a revision and the failures", () => {
  const current = currentStep(steps("dip"));
  assert.ok(current);
  assert.equal(workingText(current, 0, undefined), "step 2 2/3");
  assert.equal(workingText(current, 1, 2), "step 2 2/3 +2 steps · 1 failed");
});

test("a plan of up to eight steps lists every step", () => {
  assert.deepEqual(
    planRows(steps("ddddddip")).map((row) => (row.kind === "step" ? row.index : row.kind)),
    [0, 1, 2, 3, 4, 5, 6, 7],
  );
});

test("a plan of nine steps or more draws the window: done count, active step, next step, the rest", () => {
  assert.deepEqual(planRows(steps("dddipppppp")), [
    { kind: "earlier", done: 3, skipped: 0, steps: [0, 1, 2] },
    { kind: "step", index: 3 },
    { kind: "step", index: 4 },
    { kind: "rest", count: 5 },
  ]);
  assert.deepEqual(planRows(steps("ppppppppp")), [
    { kind: "earlier", done: 0, skipped: 0, steps: [] },
    { kind: "step", index: 0 },
    { kind: "step", index: 1 },
    { kind: "rest", count: 7 },
  ]);
  // With the window off, a long plan lists every step while the list fits in a third of the terminal.
  assert.equal(listedStepLimit(60, false), 20);
  assert.equal(listedStepLimit(60, true), 8);
  assert.equal(listedStepLimit(18, false), 6, "a short pane lists fewer steps");
  assert.equal(listedStepLimit(18, true), 6);
  assert.equal(listedStepLimit(6, false), 4, "the window itself always fits");
  assert.deepEqual(planRows(steps("dddipppppp"), listedStepLimit(60, false)).map((row) => (row.kind === "step" ? row.index : row.kind)), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(planRows(steps("dddipppppp"), listedStepLimit(18, false)).length, 4, "ten steps in a short pane draw the four-row window");
  // The next step is the last one: the fourth row says so.
  assert.deepEqual(planRows(steps("dddddddip")).at(-1), { kind: "rest", count: 0 });
  // Open steps before the active one count too, also when none comes after it.
  assert.deepEqual(planRows(steps("pppppppppi")), [{ kind: "earlier", done: 0, skipped: 0, steps: [] }, { kind: "step", index: 9 }, { kind: "rest", count: 9 }]);
  // The active step is the last one: there is no next step and no fourth row.
  assert.deepEqual(planRows(steps("ddddddddi")), [{ kind: "earlier", done: 8, skipped: 0, steps: [0, 1, 2, 3, 4, 5, 6, 7] }, { kind: "step", index: 8 }]);
});

test("the window counts skipped steps apart from done ones and never folds a failed step", () => {
  assert.deepEqual(planRows(steps("dsfdipppp")), [
    { kind: "earlier", done: 2, skipped: 1, steps: [0, 1, 3] },
    { kind: "step", index: 2 },
    { kind: "step", index: 4 },
    { kind: "step", index: 5 },
    { kind: "rest", count: 3 },
  ]);
});

test("the first sight of a plan is a baseline; later changes are stamped when seen", () => {
  const restored = trackSteps([], steps("dip"), 1_000, true);
  assert.deepEqual(restored.map((mark) => mark.since), [undefined, undefined, undefined]);
  const next = trackSteps(restored, steps("ddi"), 5_000, false);
  assert.deepEqual(next.map((mark) => mark.since), [undefined, 5_000, 5_000]);
  const same = trackSteps(next, steps("ddi"), 9_000, false);
  assert.deepEqual(same.map((mark) => mark.since), [undefined, 5_000, 5_000]);
});

test("a plan made live starts the active step's timer; a step that arrives finished does not flash", () => {
  assert.deepEqual(trackSteps([], steps("dip"), 2_000, false).map((mark) => mark.since), [undefined, 2_000, undefined]);
});

test("steps are matched by title and repeat, so a reworded or repeated step is told apart", () => {
  const twice: PlanStep[] = [{ title: "run tests", status: "done" }, { title: "run tests", status: "in_progress" }];
  const first = trackSteps([], twice, 0, true);
  const second = trackSteps(first, [{ title: "run tests", status: "done" }, { title: "run tests", status: "done" }], 7, false);
  assert.deepEqual(second.map((mark) => mark.since), [undefined, 7]);
  const reworded = trackSteps(second, [{ title: "run all tests", status: "in_progress" }], 9, false);
  assert.deepEqual(reworded.map((mark) => mark.since), [9]);
});

test("a step seen to start and finish keeps how long it ran; one never seen to start has no duration", () => {
  const started = trackSteps([], steps("ip"), 0, false);
  const finished = trackSteps(started, steps("di"), 12_000, false);
  assert.equal(stepDuration(finished[0]), 12_000);
  assert.equal(stepDuration(finished[1]), undefined);
  // Still the same duration once later steps change.
  assert.equal(stepDuration(trackSteps(finished, steps("dd"), 20_000, false)[0]), 12_000);
  const failed = trackSteps(started, steps("fi"), 3_000, false);
  assert.equal(stepDuration(failed[0]), 3_000);
  // A restored plan has no start to measure from.
  assert.equal(stepDuration(trackSteps(trackSteps([], steps("ip"), 0, true), steps("di"), 12_000, false)[0]), undefined);
  // A skipped step did not run.
  assert.equal(stepDuration(trackSteps(started, steps("si"), 5_000, false)[0]), undefined);
});

test("frames run while the agent works or a finished step settles, then stop", () => {
  const marks = trackSteps(trackSteps([], steps("ip"), 0, true), steps("di"), 1_000, false);
  assert.equal(needsFrames(true, [], 0, 600), true);
  assert.equal(needsFrames(false, marks, 1_300, 600), true);
  assert.equal(needsFrames(false, marks, 1_600, 600), false);
  const failed = trackSteps(trackSteps([], steps("i"), 0, true), steps("f"), 1_000, false);
  assert.equal(needsFrames(false, failed, 1_300, 600), true);
  assert.equal(needsFrames(false, failed, 1_600, 600), false);
  // A revision tag lands for as long as a finished step settles.
  assert.equal(needsFrames(false, [], 1_300, 600, 1_000), true);
  assert.equal(needsFrames(false, [], 1_600, 600, 1_000), false);
  // A restored plan has nothing settling.
  assert.equal(needsFrames(false, trackSteps([], steps("di"), 0, true), 0, 600), false);
});

test("the folded finished steps read as a check-all mark and a count", () => {
  assert.equal(earlierText(3, 0), `${DONE_MARK} 3`);
  assert.equal(earlierText(2, 1), `${DONE_MARK} 2 · ─ 1 skipped`);
  assert.equal(earlierText(0, 2), "─ 2 skipped");
});

test("the plan is the latest update_plan result on the branch", () => {
  const result = (toolName: string, details: unknown) => ({ type: "message", message: { role: "toolResult", toolName, details } });
  const entries = [result("update_plan", { steps: steps("ip") }), result("bash", {}), result("update_plan", { steps: steps("di") })];
  assert.deepEqual(planFromBranch(entries), steps("di"));
  assert.deepEqual(planFromBranch([result("bash", {}), { type: "compaction" }]), []);
  assert.deepEqual(planFromBranch([result("update_plan", { steps: steps("i") }), result("update_plan", undefined)]), []);
});

test("activity names what the last started tool does", () => {
  assert.equal(activityText(undefined), "Thinking…");
  assert.equal(activityText("bash"), "Running command…");
  assert.equal(activityText("lsp_hover"), "Working…");
});

test("a setting named like a property every object has is reported, not read", () => {
  assert.deepEqual(parsePlanSettings('{"plan":{"toString":1}}').problems, ['"plan.toString" is not a setting']);
});
