import assert from "node:assert/strict";
import { test } from "node:test";
import {
  printedOutput,
  asksForInput,
  formatBytes,
  gitTransfer,
  isTestCommand,
  meterCell,
  newLiveOutput,
  outputRates,
  recordOutput,
  silentFor,
  silentLabel,
  SILENT_MARK,
  sparkCells,
  TAIL_CHANGE_MS,
  TAIL_FADE_OUT_MS,
  TAIL_EASE_IN_MS,
  tailRuns,
  testCounts,
  wirePulse,
  writeSize,
} from "../compact-tool-rows/live-format.ts";

test("output is recorded when the snapshot changes, and only then", () => {
  const live = newLiveOutput();
  assert.equal(recordOutput(live, "", undefined, 1_000), false, "no output yet");
  assert.equal(recordOutput(live, "compiling\n", undefined, 2_000), true);
  assert.deepEqual([live.lines, live.latestLine, live.lastOutputAt], [1, "compiling", 2_000]);
  assert.equal(recordOutput(live, "compiling\n", undefined, 3_000), false, "the same snapshot is not new output");
  assert.equal(live.lastOutputAt, 2_000);
  assert.equal(recordOutput(live, "compiling\n\x1b[32m 10%\r 55%\x1b[0m\n\n", undefined, 4_000), true);
  assert.deepEqual([live.lines, live.latestLine, live.latestLineAt], [2, "55%", 4_000], "colour codes and overwritten text are dropped");
  recordOutput(live, "tail only", 5_000, 5_000);
  assert.equal(live.lines, 5_000, "pi's own count wins when it has cut the text");
});

test("rates are the lines gained in each span, oldest first", () => {
  const live = newLiveOutput();
  recordOutput(live, "a", 2, 1_000);
  recordOutput(live, "b", 10, 2_500);
  recordOutput(live, "c", 11, 3_900);
  assert.deepEqual(outputRates(live, 4_000, 4, 1_000), [2, 0, 8, 1]);
  assert.deepEqual(outputRates(live, 9_000, 3, 1_000), [0, 0, 0], "a stalled command flattens");
});

test("the meter and the sparkline scale to the fullest rate and rest on the lowest mark", () => {
  assert.equal(meterCell(0, 10), "▁");
  assert.equal(meterCell(1, 10), "▂");
  assert.equal(meterCell(10, 10), "█");
  assert.equal(meterCell(99, 10), "█");
  assert.equal(sparkCells([0, 0, 4, 4, 0, 4, 4, 0], 4), "⠀⣿⢸⡇");
  assert.equal(sparkCells([1, 2, 3], 4), "⣠⠆".replace("⠆", String.fromCodePoint(0x2800 + 0x40 + 0x04 + 0x02)));
  assert.equal([...sparkCells([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10)].length, 5);
});

test("a call is silent after two and a half seconds without output, counted from its start or its last output", () => {
  const live = newLiveOutput();
  assert.equal(silentFor(live, undefined, 9_000), 0, "a call that has not started is not silent");
  assert.equal(silentFor(live, 1_000, 3_000), 0);
  assert.equal(silentFor(live, 1_000, 3_500), 2_500);
  recordOutput(live, "x", undefined, 3_600);
  assert.equal(silentFor(live, 1_000, 4_000), 0, "output ends the silence");
  assert.equal(silentFor(live, 1_000, 7_600), 4_000);
});

test("silence counts its seconds only when they differ from the timer beside it", () => {
  assert.equal(silentLabel(14_200, false), SILENT_MARK, "no output yet: the timer already shows the same seconds");
  assert.equal(silentLabel(5_900, true), `${SILENT_MARK} 5s`, "quiet after output: a count of its own");
});

test("a last line that asks something is taken as a wait for input", () => {
  for (const line of ["Proceed? [y/N]", "Overwrite (y/n)", "Are you sure you want to continue connecting (yes/no/[fingerprint])?", "Password:", "Enter passphrase for key '/x': ", "Press any key to continue"]) {
    assert.equal(asksForInput(line), true, line);
  }
  for (const line of ["compiled 86 modules", "What's new: faster builds.", "Password accepted", ""]) {
    assert.equal(asksForInput(line), false, line);
  }
});

test("test commands and their per-test lines are recognised", () => {
  for (const command of ["pytest -q", "cd app && npm test", "npm run test -- --watch=false", "cargo test --workspace", "go test ./...", "node --test tests/*.test.ts", "pnpm vitest run"]) {
    assert.equal(isTestCommand(command), true, command);
  }
  for (const command of ["npm run build", "echo pytest-cov", "cat test.log"]) assert.equal(isTestCommand(command), false, command);
  assert.deepEqual(testCounts("tests/test_a.py ..F.  [ 50%]\ntests/test_b.py ....E [100%]"), { passed: 7, failed: 2 });
  assert.deepEqual(testCounts("✔ adds (0.1ms)\n✖ subtracts (0.2ms)\nℹ pass 1"), { passed: 1, failed: 1 });
  assert.deepEqual(testCounts("test parser::empty ... ok\ntest parser::bad ... FAILED\n--- PASS: TestA\n--- FAIL: TestB"), { passed: 2, failed: 2 });
  assert.deepEqual(testCounts("ok 1 - a\nnot ok 2 - b\n PASS  src/a.test.ts\n FAIL  src/b.test.ts"), { passed: 2, failed: 2 });
  assert.deepEqual(testCounts("building...\nok"), { passed: 0, failed: 0 });
});

// What each runner printed for the same small suite, cut to the lines that carry marks and the headings around them.
const RUNS: [string, { passed: number; failed: number }, string][] = [
  ["cargo test", { passed: 1, failed: 1 }, "running 2 tests\ntest a ... ok\ntest b ... FAILED\n\nfailures:\n\n---- b stdout ----\n\nthread 'b' (1455) panicked at src/lib.rs:4:8:\nno\n\nfailures:\n    b\n\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n\nerror: test failed, to rerun pass `--lib`"],
  ["cargo test --no-fail-fast", { passed: 2, failed: 1 }, "running 1 test\ntest b ... FAILED\n\nfailures:\n    b\n\ntest result: FAILED. 0 passed; 1 failed\n\nrunning 2 tests\ntest a ... ok\ntest c ... ok\n\ntest result: ok. 2 passed; 0 failed"],
  ["go test -v", { passed: 1, failed: 1 }, "=== RUN   TestA\n--- PASS: TestA (0.00s)\n=== RUN   TestB\n    x_test.go:4: no\n--- FAIL: TestB (0.00s)\nFAIL\nFAIL\texample.com/x\t0.395s\nFAIL"],
  ["go test -v, all pass", { passed: 2, failed: 0 }, "=== RUN   TestA\n--- PASS: TestA (0.00s)\n=== RUN   TestB\n--- PASS: TestB (0.00s)\nPASS\nok  \texample.com/x\t0.303s"],
  ["go test", { passed: 0, failed: 1 }, "--- FAIL: TestB (0.00s)\n    x_test.go:4: no\nFAIL\nFAIL\texample.com/x\t0.129s\nFAIL"],
  ["pytest", { passed: 1, failed: 1 }, "============================= test session starts ==============================\ncollected 2 items\n\ntest_a.py .F                                                             [100%]\n\n=================================== FAILURES ===================================\n____________________________________ test_b ____________________________________\n\ntest_a.py:2: AssertionError\n=========================== short test summary info ============================\nFAILED test_a.py::test_b - assert 1 == 2\n========================= 1 failed, 1 passed in 0.02s =========================="],
  ["pytest -v", { passed: 1, failed: 1 }, "test_a.py::test_a PASSED                                                 [ 50%]\ntest_a.py::test_b FAILED                                                 [100%]\n\n=================================== FAILURES ===================================\n=========================== short test summary info ============================\nFAILED test_a.py::test_b - assert 1 == 2\n========================= 1 failed, 1 passed in 0.01s =========================="],
  ["pytest -q", { passed: 1, failed: 1 }, ".F                                                                       [100%]\n=================================== FAILURES ===================================\n=========================== short test summary info ============================\nFAILED test_a.py::test_b - assert 1 == 2\n1 failed, 1 passed in 0.01s"],
  ["node --test", { passed: 3, failed: 1 }, "✔ a (0.335542ms)\n▶ suite\n  ✔ c (0.063625ms)\n  ✖ b (0.8365ms)\n✖ suite (1.112459ms)\n▶ green\n  ✔ d (0.071667ms)\n✔ green (0.664ms)\nℹ tests 4\nℹ pass 3\nℹ fail 1\n\n✖ failing tests:\n\ntest at n.test.mjs:4:48\n✖ b (0.8365ms)\n  AssertionError [ERR_ASSERTION]: 1 == 2"],
  ["mocha", { passed: 1, failed: 2 }, "\n  s\n    ✔ good\n    1) bad\n    2) worse\n\n\n  1 passing (1ms)\n  2 failing\n\n  1) s\n       bad:\n     Error: no\n\n  2) s\n       worse:\n     Error: no"],
  ["vitest", { passed: 1, failed: 1 }, " RUN  v5.1.2 /x\n\n ✓ b.test.js (1 test) 2ms\n ❯ a.test.js (2 tests | 1 failed) 5ms\n   × b 4ms\n\n⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  a.test.js > b\nAssertionError: expected 1 to be 2 // Object.is equality\n\n Test Files  1 failed | 1 passed (2)"],
];
test("what a command printed leaves out what pi adds to its result", () => {
  for (const [text, printed] of [
    ["(no output)", ""],
    ["(no output)\n\nCommand exited with code 1", ""],
    ["boom\n\nCommand exited with code 2", "boom"],
    ["Command aborted", ""],
    ["a\n\nCommand timed out after 5 seconds", "a"],
    ["a\nb\n\n[Showing lines 5-6 of 6. Full output: /tmp/pi-bash-1.log]\n\nCommand exited with code 2", "a\nb"],
    ["see: Command exited with code 2\nbye", "see: Command exited with code 2\nbye"],
  ]) assert.equal(printedOutput(text), printed);
});

test("testCounts counts a test once in a runner's whole output", () => {
  for (const [name, counts, output] of RUNS) assert.deepEqual(testCounts(output), counts, name);
});

test("git transfers are told from other git commands", () => {
  assert.deepEqual(gitTransfer("git push"), { action: "push", remote: "origin" });
  assert.deepEqual(gitTransfer("cd repo && git -C x fetch upstream main"), { action: "fetch", remote: "upstream" });
  assert.deepEqual(gitTransfer("git pull --rebase"), { action: "pull", remote: "origin" });
  assert.deepEqual(gitTransfer("git clone https://example.com/a.git"), { action: "clone", remote: "origin" });
  assert.deepEqual(gitTransfer("git push --dry-run fork main"), { action: "push", remote: "fork" });
  assert.deepEqual(gitTransfer("git fetch --dry-run -p; echo done"), { action: "fetch", remote: "origin" });
  assert.equal(gitTransfer("git status"), undefined);
  assert.equal(gitTransfer("echo git pushes"), undefined);
});

test("the wire pulse crosses the wire and starts again", () => {
  assert.equal(wirePulse(0, 8), 0);
  assert.equal(wirePulse(600, 8), 4);
  assert.equal(wirePulse(1_199, 8), 7);
  assert.equal(wirePulse(1_200, 8), 0);
});

test("a file being written shows its line count and its size", () => {
  assert.deepEqual(writeSize("ab\nabcdefgh\n\nabcd"), { lines: 4, bytes: 17 });
  assert.deepEqual(writeSize("日本"), { lines: 1, bytes: 6 });
  assert.equal(formatBytes(512), "512B");
  assert.equal(formatBytes(3_277), "3.2KB");
  assert.equal(formatBytes(1_048_524), "1023.9KB");
  assert.equal(formatBytes(1_048_525), "1.0MB");
  assert.equal(formatBytes(1_500_000), "1.4MB");
});

test("recordOutput keeps the line the newest one replaced, and when it came", () => {
  const live = newLiveOutput();
  recordOutput(live, "PASS src/auth.test.ts\n", undefined, 1_000);
  assert.deepEqual([live.previousLine, live.previousLineAt], ["", 0]);
  recordOutput(live, "PASS src/auth.test.ts\nPASS src/cart.test.ts\n", undefined, 1_600);
  assert.deepEqual([live.previousLine, live.previousLineAt, live.latestLine, live.latestLineAt], ["PASS src/auth.test.ts", 1_000, "PASS src/cart.test.ts", 1_600]);
  recordOutput(live, "PASS src/auth.test.ts\nPASS src/cart.test.ts\n", 3, 2_000);
  assert.equal(live.previousLine, "PASS src/auth.test.ts", "a new count with the same line keeps the line before");
});

const OLD = "PASS src/auth.test.ts";
const NEW = "PASS src/cart.test.ts";
/** The text and the changed part of each frame, every 10 ms from 0 to 400 ms. */
const film = (previous: string, latest: string, gap: number) =>
  Array.from({ length: 41 }, (_, i) => ({ ms: i * 10, runs: tailRuns(previous, latest, i * 10, gap) }));

test("tailRuns changes only the characters that differ, out then in, and is still from 280 ms", () => {
  for (const { ms, runs } of film(OLD, NEW, 5_000)) {
    const text = runs.map((r) => r.text).join("");
    const moving = runs.filter((r) => r.tone !== "rest").map((r) => r.text).join("");
    if (ms < TAIL_FADE_OUT_MS) assert.deepEqual([text, moving], [OLD, "auth"], `${ms} ms`);
    else if (ms < TAIL_CHANGE_MS) assert.deepEqual([text, moving], [NEW, "cart"], `${ms} ms`);
    else assert.deepEqual(runs, [{ text: NEW, tone: "rest", amount: 0 }], `${ms} ms`);
  }
  assert.equal(TAIL_CHANGE_MS, 280);
  const at = (ms: number) => tailRuns(OLD, NEW, ms, 5_000).find((r) => r.tone !== "rest");
  assert.deepEqual([at(0)?.tone, at(0)?.amount], ["out", 0], "the old characters start at rest");
  assert.ok((at(90)?.amount ?? 0) > 0.9, "and are nearly faded by the end of the fade-out");
  assert.deepEqual([at(100)?.tone, at(100)?.amount], ["in", 1], "the new characters start at emphasis");
  assert.ok((at(250)?.amount ?? 1) < 0.05);
});

test("tailRuns: a first line, or one that only grows, eases in without a fade-out", () => {
  assert.equal(tailRuns("", "compiling", 0, 5_000)[0].tone, "in");
  const grown = tailRuns("step 1", "step 1 done", 0, 5_000);
  assert.deepEqual(grown.map((r) => [r.text, r.tone]), [["step 1", "rest"], [" done", "in"]]);
});

test("tailRuns: a line that comes before the last change ends skips the fade-out, weaker the sooner it came", () => {
  const runs = tailRuns(OLD, NEW, 0, 200);
  assert.equal(runs.map((r) => r.text).join(""), NEW, "the newest line shows at once");
  const peak = runs.find((r) => r.tone === "in")?.amount ?? 0;
  assert.ok(Math.abs(peak - 200 / TAIL_CHANGE_MS) < 1e-9);
  // Fast output, a line every 50 ms: the changed characters never rise above a fifth of the way to emphasis.
  for (const { runs: frame } of film(OLD, NEW, 50)) for (const r of frame) assert.ok(r.tone === "rest" || (r.tone === "in" && r.amount <= 0.2));
  for (const { ms, runs: frame } of film(OLD, NEW, 50)) if (ms >= TAIL_EASE_IN_MS) assert.equal(frame.length, 1, `${ms} ms`);
});
