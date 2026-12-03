import assert from "node:assert/strict";
import { test } from "node:test";
import { isWorkflowFinishedOnly, parseWorkflowFinished } from "../compact-tool-rows/workflow-summary-format.ts";

test("isWorkflowFinishedOnly matches workflow-level finished notices and excludes questions/subagent items", () => {
  assert.equal(isWorkflowFinishedOnly([{ kind: "finished", wid: "01M8", text: "01M8 (01M8) done: 4 ok" }]), true);
  assert.equal(isWorkflowFinishedOnly([{ kind: "finished", wid: "01M8", call: "01M8/tasks:0@1", text: "done" }]), false);
  assert.equal(isWorkflowFinishedOnly([{ kind: "question", wid: "01M8", text: "which file?" }]), false);
  assert.equal(isWorkflowFinishedOnly([]), false);
});

test("parseWorkflowFinished drops duplicate wid, keeps custom name, and picks status tone", () => {
  assert.deepEqual(
    parseWorkflowFinished({ kind: "finished", text: "01M8VG (01M8VG) done: 4 ok\ntasks:0: ok\n  done" }),
    { tone: "success", icon: "✓", heading: "Workflow finished", detail: "4 ok" },
  );
  assert.deepEqual(
    parseWorkflowFinished({ kind: "finished", text: "nightly-qa (01M8VG) failed: 1 failed, 3 ok" }),
    { tone: "error", icon: "✗", heading: "Workflow nightly-qa finished", detail: "1 failed, 3 ok" },
  );
  assert.deepEqual(
    parseWorkflowFinished({ kind: "finished", text: "01M8VG (01M8VG) stopped: 1 stopped" }),
    { tone: "warning", icon: "■", heading: "Workflow finished", detail: "1 stopped" },
  );
});
