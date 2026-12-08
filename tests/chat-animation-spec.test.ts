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

test("an unknown kind names the kinds there are", () => {
  assert.deepEqual(errors({ kind: "frames" }), ["kind must be progress, flow, wave or steps"]);
});
