// The chat animation spec: what a model may write, and the sentence it gets for each refused field.
// Run: node --import ./tests/harness/register.mjs --test tests/chat-animation-spec.test.ts   (from pi-tatui/)
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateSpec } from "../compact-tool-rows/chat-animation/spec.ts";

const errors = (input: unknown) => {
  const result = validateSpec(input);
  return "errors" in result ? result.errors : [];
};

test("each kind's sample is accepted", () => {
  for (const spec of [
    { kind: "progress", label: "Indexing", value: 0.5 },
    { kind: "flow", nodes: ["edit", "push"] },
    { kind: "wave", shape: "comet wake", label: "Writing" },
    { kind: "steps", steps: [{ title: "a", status: "done" }, { title: "b", status: "active" }] },
    { kind: "git", op: "push", branch: "main", range: "1413b23..f79512c" },
    { kind: "git", op: "commit" },
    { kind: "meter", label: "Context", value: 680_000, max: 1_000_000, unit: "tokens" },
    { kind: "sparkline", label: "Build time", values: [42, 40, 31], unit: "s" },
  ]) {
    assert.deepEqual(errors(spec), [], JSON.stringify(spec));
  }
});

test("flow: 2 to 5 nodes of 1 to 12 characters", () => {
  assert.deepEqual(errors({ kind: "flow", nodes: ["one"] }), ["nodes must list 2 to 5 names"]);
  assert.deepEqual(errors({ kind: "flow", nodes: ["one", "a name far too long"] }), ["nodes[1] must be 1 to 12 characters"]);
});

test("wave: a known shape, a label, 4 to 16 cells, 500 to 3000 ms", () => {
  assert.deepEqual(errors({ kind: "wave", shape: "spiral", label: "x", cells: 2, durationMs: 9_000 }), [
    "shape must be one of swell, helix, comet, ribbon, pulse, voice, sine, comet wake, ekg",
    "cells must be a whole number from 4 to 16",
    "durationMs must be from 500 to 3000",
  ]);
});

test("steps: 2 to 6 steps, each with a title and a known status", () => {
  assert.deepEqual(errors({ kind: "steps", steps: [{ title: "a", status: "done" }] }), ["steps must list 2 to 6 steps"]);
  assert.deepEqual(errors({ kind: "steps", steps: [{ title: "", status: "done" }, { title: "b", status: "maybe" }] }), [
    "steps[0].title must be 1 to 40 characters",
    "steps[1].status must be done, active, pending, failed or skipped",
  ]);
});

test("git: a known op, a branch but for a commit, a known result", () => {
  assert.deepEqual(errors({ kind: "git", op: "fetch", result: "maybe" }), [
    "op must be push, pull, commit, merge, branch or rebase",
    "branch must be a non-empty string",
    "result must be ok, rejected or conflict",
  ]);
  assert.deepEqual(errors({ kind: "git", op: "push" }), ["branch must be a non-empty string"]);
});

test("meter: value from 0 to max, a share for warnAt", () => {
  assert.deepEqual(errors({ kind: "meter", label: "Disk", value: 12, max: 10, warnAt: 2 }), ["value must be a number from 0 to max", "warnAt must be a share above 0, up to 1"]);
  assert.deepEqual(errors({ kind: "meter", label: "Disk", value: 1, max: 0 }), ["max must be a number above 0"]);
});

test("sparkline: 2 to 40 numbers, none below 0", () => {
  assert.deepEqual(errors({ kind: "sparkline", label: "x", values: [3] }), ["values must list 2 to 40 numbers, none below 0"]);
  assert.deepEqual(errors({ kind: "sparkline", label: "x", values: [3, -1] }), ["values must list 2 to 40 numbers, none below 0"]);
});

test("an unknown kind names the kinds there are", () => {
  assert.deepEqual(errors({ kind: "frames" }), ["kind must be progress, flow, wave, steps, git, meter or sparkline"]);
});
