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
    { kind: "tests", passed: 41, failed: 2, skipped: 3, label: "auth suite" },
    { kind: "diff", file: "auth.ts", added: 66, removed: 4 },
    { kind: "agents", agents: [{ role: "scout", state: "done" }, { role: "reviewer", state: "working" }] },
    { kind: "kpi", columns: [{ label: "Revenue", value: 12_400, sub: "+8% week" }, { label: "Uptime", value: "99.98%" }], celebrate: true },
    { kind: "segments", label: "Disk", parts: [{ label: "logs", value: 30, token: "warning" }, { label: "db", value: 45 }], max: 100, high: 70, crit: 90, unit: "GB" },
    { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }, { label: "Size", value: "1.2 MB" }], footer: "shipped 14:02", celebrate: true },
  ]) {
    assert.deepEqual(errors(spec), [], JSON.stringify(spec));
  }
});

test("control codes and line breaks in a spec's text are taken out, not refused", () => {
  const cleaned = (input: unknown) => {
    const result = validateSpec(input);
    return "spec" in result ? result.spec : result.errors;
  };
  assert.deepEqual(cleaned({ kind: "progress", label: "a\x1b]52;c;QQ==\x07b", value: 0.5 }), { kind: "progress", label: "ab", value: 0.5 });
  assert.deepEqual(cleaned({ kind: "flow", nodes: ["a\x1b[2J\n\tb", "c"] }), { kind: "flow", nodes: ["a b", "c"] });
  assert.deepEqual(cleaned({ kind: "card", title: "\x1b[2J", rows: [{ label: "a\r\nb", value: "c\x9b2J" }] }), { kind: "card", title: "", rows: [{ label: "a b", value: "c" }] });
  const plain = { kind: "progress", label: "a", value: 0.5 };
  assert.equal(cleaned(plain), plain);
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

test("tests: whole counts, at least one test", () => {
  assert.deepEqual(errors({ kind: "tests", passed: 1.5, failed: -1 }), ["passed must be a whole number, 0 or more", "failed must be a whole number, 0 or more"]);
  assert.deepEqual(errors({ kind: "tests", passed: 0, failed: 0 }), ["count at least one test"]);
});

test("diff: a file and whole counts", () => {
  assert.deepEqual(errors({ kind: "diff", file: "", added: 2, removed: -3 }), ["file must be a non-empty string", "removed must be a whole number, 0 or more"]);
});

test("agents: 1 to 8, each a known role and state", () => {
  assert.deepEqual(errors({ kind: "agents", agents: [] }), ["agents must list 1 to 8 agents"]);
  assert.deepEqual(errors({ kind: "agents", agents: [{ role: "chef", state: "cooking" }] }), [
    "agents[0].role must be one of scout, researcher, reviewer, verifier, worker, oracle, adversary, delegate, check-fixer",
    "agents[0].state must be working, done, failed, asking or queued",
  ]);
});

test("kpi: 2 to 4 columns, each a label, a value and an optional sub", () => {
  assert.deepEqual(errors({ kind: "kpi", columns: [{ label: "a", value: 1 }] }), ["columns must list 2 to 4 columns"]);
  assert.deepEqual(errors({ kind: "kpi", columns: [{ label: "", value: -1 }, { label: "b", value: "x".repeat(13), sub: "" }] }), [
    "columns[0].label must be 1 to 24 characters",
    "columns[0].value must be a number, 0 or more, or 1 to 12 characters",
    "columns[1].value must be a number, 0 or more, or 1 to 12 characters",
    "columns[1].sub must be 1 to 24 characters",
  ]);
});

test("segments: 1 to 6 parts, high below crit, both within max", () => {
  assert.deepEqual(errors({ kind: "segments", label: "Disk", parts: [] }), ["parts must list 1 to 6 parts"]);
  assert.deepEqual(errors({ kind: "segments", label: "Disk", parts: [{ label: "a", value: -1, token: "pink" }] }), [
    "parts[0].value must be a number, 0 or more",
    "parts[0].token must be one of accent, mdLink, success, warning, error, muted, dim, text",
  ]);
  assert.deepEqual(errors({ kind: "segments", label: "Disk", parts: [{ label: "a", value: 60 }, { label: "b", value: 50 }], max: 100 }), ["parts add up to 110, above max 100"]);
  assert.deepEqual(errors({ kind: "segments", label: "Disk", parts: [{ label: "a", value: 6 }], max: 10, high: 9, crit: 8 }), ["high must be below crit"]);
  assert.deepEqual(errors({ kind: "segments", label: "Disk", parts: [{ label: "a", value: 6 }], max: 10, crit: 12 }), ["crit must be a number from 0 to max"]);
});

test("card: a title, 1 to 8 rows, an optional footer", () => {
  assert.deepEqual(errors({ kind: "card", title: "", rows: [] }), ["title must be a non-empty string", "rows must list 1 to 8 rows"]);
  assert.deepEqual(errors({ kind: "card", title: "T", rows: [{ label: "a" }], footer: "" }), ["rows[0].value must be 1 to 40 characters", "footer must be a non-empty string"]);
});

test("celebrate is true or false, and only on kpi, segments, card and dashboard", () => {
  assert.deepEqual(errors({ kind: "card", title: "T", rows: [{ label: "a", value: "b" }], celebrate: "yes" }), ["celebrate must be true or false"]);
  assert.deepEqual(errors({ kind: "progress", label: "x", value: 1, celebrate: true }), ["celebrate is for kpi, segments, card and dashboard"]);
});

const DASHBOARD = {
  kind: "dashboard",
  title: "SESSION",
  subtitle: "pi-tatui · opus 5.5",
  status: { label: "HIGH", token: "warning" },
  kpis: [{ label: "CONTEXT", value: 412_000, sub: "of 1M" }, { label: "COST", value: "$4.82" }],
  bar: { label: "CONTEXT, BY PART", parts: [{ label: "files", value: 210 }], max: 1000, high: 700, crit: 900, unit: "K" },
  table: { title: "TOOLS BY TIME", column: "TIME", unit: "s", highlight: 0, inspect: "bash · 74 calls", rows: [{ label: "bash", value: 412, trend: [3, 5] }] },
  chart: { title: "CONTEXT", values: [40, 62], threshold: 800, unit: "K", from: "-20", to: "now" },
  events: [{ time: "13:35:36", text: "verify.sh exit 0", token: "success" }],
  celebrate: true,
};

test("dashboard: the sample, and only title and kpis required", () => {
  assert.deepEqual(errors(DASHBOARD), []);
  assert.deepEqual(errors({ kind: "dashboard", title: "S", kpis: DASHBOARD.kpis }), []);
  assert.deepEqual(errors({ kind: "dashboard", title: "x".repeat(25), kpis: [] }), ["title has 25 characters; at most 24", "kpis must list 2 to 4 columns"]);
});

test("saved specs stay accepted: events without a chart, markers above the parts' sum, a colour on any kind", () => {
  const { chart: _chart, ...chartless } = DASHBOARD;
  assert.deepEqual(errors(chartless), []);
  const bar = { label: "Disk", parts: [{ label: "logs", value: 30 }], high: 70, crit: 90 };
  assert.deepEqual(errors({ kind: "segments", ...bar, color: "error" }), []);
  assert.deepEqual(errors({ ...DASHBOARD, bar, color: "error" }), []);
  assert.deepEqual(errors({ kind: "meter", label: "Disk", value: 1, max: 2, color: "error" }), []);
});

test("dashboard: badge is subagents or left out", () => {
  assert.deepEqual(errors({ ...DASHBOARD, badge: "subagents" }), []);
  assert.deepEqual(errors({ ...DASHBOARD, badge: "spinner" }), ['badge must be "subagents"']);
});

test("dashboard: each section's limits, named by their path", () => {
  const bad = (extra: object) => errors({ ...DASHBOARD, ...extra });
  assert.deepEqual(bad({ status: { label: "VERY HIGH NOW", token: "pink" } }), ["status.label must be 1 to 10 characters", "status.token must be one of accent, mdLink, success, warning, error, muted, dim, text"]);
  assert.deepEqual(bad({ bar: { label: "B", parts: [] } }), ["bar.parts must list 1 to 6 parts"]);
  assert.deepEqual(bad({ table: { title: "T", rows: Array.from({ length: 6 }, () => ({ label: "a", value: 1 })) } }), ["table.rows must list 1 to 5 rows"]);
  assert.deepEqual(bad({ table: { title: "T", highlight: 2, rows: [{ label: "", value: -1, trend: [1] }] } }), [
    "table.rows[0].label must be 1 to 16 characters",
    "table.rows[0].value must be a number, 0 or more",
    "table.rows[0].trend must list 2 to 20 numbers",
    "table.highlight must be a row number from 0 to 0",
  ]);
  assert.deepEqual(bad({ chart: { title: "C", values: [1], threshold: -1, from: "a long label" } }), [
    "chart.values must list 2 to 40 numbers, none below 0",
    "chart.threshold must be a number, 0 or more",
    "chart.from must be 1 to 8 characters",
  ]);
  assert.deepEqual(bad({ events: [{ time: "13:35:36:00", text: "" }, {}, {}, {}] }), ["events must list 0 to 3 events"]);
  assert.deepEqual(bad({ events: [{ time: "13:35:36:00", text: "" }] }), ["events[0].time must be 1 to 8 characters", "events[0].text must be 1 to 40 characters"]);
});

test("an unknown kind names the kinds there are", () => {
  assert.deepEqual(errors({ kind: "frames" }), ["kind must be progress, flow, wave, steps, git, meter, sparkline, tests, diff, agents, kpi, segments, card or dashboard"]);
});
