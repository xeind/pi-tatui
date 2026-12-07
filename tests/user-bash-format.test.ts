// A user's ! and !! run as one compact row (card user-bash-compact-row).
// Run: node --import ./tests/harness/register.mjs --test tests/user-bash-format.test.ts   (from pi-tatui/)
import assert from "node:assert/strict";
import { test } from "node:test";
import { userBashRow } from "../compact-tool-rows/user-bash-format.ts";

test("! runs in context, !! only here: the mark says which", () => {
  assert.equal(userBashRow({ command: "ls", local: false, status: "complete", exitCode: 0 }, 0).mark, "!");
  assert.equal(userBashRow({ command: "ls", local: true, status: "complete", exitCode: 0 }, 0).mark, "!!");
});

test("the right edge: the exit and the time, or running and the time so far", () => {
  const done = { command: "git status", local: false, status: "complete" as const, exitCode: 0, startedAt: 1_000, endedAt: 1_120 };
  assert.deepEqual(userBashRow(done, 9_000).right, [{ text: "exit 0", tone: "quiet" }, { text: "120ms", tone: "quiet" }]);
  const failed = { ...done, status: "error" as const, exitCode: 1, endedAt: 13_000 };
  assert.deepEqual(userBashRow(failed, 20_000).right, [{ text: "exit 1", tone: "error" }, { text: "12s", tone: "quiet" }]);
  const stopped = { ...done, status: "cancelled" as const, exitCode: undefined };
  assert.deepEqual(userBashRow(stopped, 20_000).right[0], { text: "cancelled", tone: "warning" });
  const running = { command: "npm test", local: true, status: "running" as const, startedAt: 0 };
  assert.deepEqual(userBashRow(running, 2_500).right, [{ text: "running", tone: "active" }, { text: "2.5s", tone: "quiet" }]);
  assert.deepEqual(userBashRow(running, 300).right, [{ text: "running", tone: "active" }]);
});

test("a run restored from history has no time: when it ran is not known", () => {
  assert.deepEqual(userBashRow({ command: "ls", local: false, status: "complete", exitCode: 0 }, 5_000).right, [{ text: "exit 0", tone: "quiet" }]);
});

test("the command is one line: newlines become spaces", () => {
  assert.equal(userBashRow({ command: "cd x &&\n  make", local: false, status: "running" }, 0).command, "cd x && make");
});
