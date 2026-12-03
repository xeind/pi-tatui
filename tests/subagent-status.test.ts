import assert from "node:assert/strict";
import { test } from "node:test";
import { subagentStatusText } from "../subagent-status.ts";

const idle = { working: 0, asking: 0, queued: 0, paused: 0, costUsd: 0 };

test("no subagent work and no spend shows nothing", () => {
  assert.equal(subagentStatusText(idle), undefined);
});

test("live counts and spend are listed, zero counts left out", () => {
  assert.equal(subagentStatusText({ ...idle, working: 2, asking: 1, costUsd: 0.137 }), "agents 2 working · 1 asking · $0.14");
});

test("spend stays after the work ends", () => {
  assert.equal(subagentStatusText({ ...idle, costUsd: 1.5 }), "agents $1.50");
});
