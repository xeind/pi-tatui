import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentState,
  beatCell,
  beatLevel,
  beatTide,
  callCount,
  changedCells,
  currentAction,
  DEFAULT_TREE_SETTINGS,
  finishedSummary,
  isLive,
  latestCalls,
  observeAgent,
  parseTreeSettings,
  queuedText,
  sessionPath,
  shortModel,
  stateCounts,
  taskOf,
  treeRows,
  treeSummary,
  type AgentCall,
  type Workflow,
} from "../compact-tool-rows/subagent-format.ts";

test("tree settings pick one drawing for each place, and a wrong entry keeps its default", () => {
  assert.deepEqual(parseTreeSettings("{}").tree, DEFAULT_TREE_SETTINGS);
  const { tree, problems } = parseTreeSettings('{"tree": {"foldedHeader": "counts", "asking": "badge", "heartbeat": "tide", "glyph": "spinner", "foldFinished": true, "rails": 1}}');
  assert.deepEqual(tree, { foldedHeader: "counts", asking: "pill", heartbeat: "tide", glyph: "spinner", foldFinished: true });
  assert.deepEqual([DEFAULT_TREE_SETTINGS.glyph, DEFAULT_TREE_SETTINGS.heartbeat], ["wave", "none"], "the wave shows activity, so no heartbeat stands beside it");
  assert.equal(DEFAULT_TREE_SETTINGS.foldFinished, false, "every finished agent keeps its row unless asked");
  assert.deepEqual(problems, ['"tree.asking" must be one of "pill", "plain"', '"tree.rails" is not a setting']);
});

test("a folded header counts each state and the finished share", () => {
  const states = ["done", "done", "working", "asking", "failed", "queued", "done"] as const;
  assert.deepEqual(stateCounts([...states]), { done: 3, working: 1, asking: 1, failed: 1, queued: 1 });
  assert.equal(finishedSummary([...states]), "4/7 finished");
});

test("finished agents share one row while others still run, and every agent keeps its place", () => {
  const rows = (states: Parameters<typeof treeRows>[0], fold = true, open = false) =>
    treeRows(states, fold, open).map((row) => (row.kind === "agent" ? String(row.index) : `done×${row.count}`));
  assert.deepEqual(rows(["done", "working", "done", "asking", "done"]), ["done×3", "1", "3"]);
  assert.deepEqual(rows(["done", "working", "queued"]), ["0", "1", "2"], "one finished agent keeps its row");
  assert.deepEqual(rows(["done", "done", "done"]), ["0", "1", "2"], "a finished tree lists every agent");
  assert.deepEqual(rows(["done", "failed", "done", "working"]), ["done×2", "1", "3"], "a failed agent keeps its row");
  assert.deepEqual(rows(["done", "working", "done"], true, true), ["0", "1", "2"], "opened by a click");
  assert.deepEqual(rows(["done", "working", "done"], false), ["0", "1", "2"], "switched off");
});

test("the first sight of an agent is a baseline; later polls mark a rise in tools and any activity", () => {
  const seen = (tools: number, lastActivity?: number): AgentCall => ({ key: "a", gen: 1, callId: "c", phase: "running", tools, lastActivity });
  const first = observeAgent(undefined, seen(12, 100), 1_000);
  assert.deepEqual(first, { tools: 12, toolsBefore: 12, lastActivity: 100, countChangedAt: undefined, beats: [] }, "a restored tree does not flash");
  const same = observeAgent(first, seen(12, 100), 3_000);
  assert.deepEqual(same, first);
  const more = observeAgent(same, seen(14, 180), 5_000);
  assert.deepEqual(more, { tools: 14, toolsBefore: 12, lastActivity: 180, countChangedAt: 5_000, beats: [5_000] }, "two calls between polls are one beat");
  assert.equal(observeAgent(more, seen(14, 260), 7_000).toolsBefore, 12, "the count before stays until the count rises again");
  const stirred = observeAgent(more, seen(14, 260), 7_000);
  assert.equal(stirred.countChangedAt, 5_000, "activity with no new tool does not touch the count");
  assert.deepEqual(stirred.beats, [5_000, 7_000]);
  let many = stirred;
  for (let poll = 0; poll < 20; poll++) many = observeAgent(many, seen(15 + poll, 300 + poll), 9_000 + poll * 2_000);
  assert.equal(many.beats.length, 8, "old beats drop out");
});

test("the short summary, for a narrow pane, names only the states that need the user", () => {
  const states = ["done", "done", "working", "asking", "queued"] as const;
  assert.equal(treeSummary([...states]), "1 working · 1 asking · 1 queued · 2/5 done");
  assert.equal(treeSummary([...states], true), "1 asking · 2/5 done");
  assert.equal(treeSummary(["done", "working"], true), "1/2 done");
  assert.equal(treeSummary(["done", "done"], true), "2 done");
});

test("a count that ticks changes only the digits that differ, set against the right edge", () => {
  const lit = (before: string, after: string) => [...after].filter((_, index) => changedCells(before, after)[index]).join("");
  assert.equal(callCount(1), "1 call");
  assert.equal(lit("   3 calls", "   4 calls"), "4");
  assert.equal(lit("  19 calls", "  20 calls"), "20");
  assert.equal(lit("9 calls", "10 calls"), "10", "a new digit is a change");
  assert.equal(lit("1 call", "   2 calls"), "2", "the old text is set against the right edge first");
  assert.equal(lit("   3 calls", "   3 calls"), "");
});

test("the heartbeat cell jumps on a beat and is flat two seconds later", () => {
  assert.equal(beatLevel([], 5_000), 0);
  assert.equal(beatLevel([5_000], 5_000), 1);
  assert.ok(beatLevel([5_000], 5_700) < 0.4);
  assert.equal(beatLevel([5_000], 7_000), 0);
  assert.deepEqual([5_000, 5_300, 6_000, 7_000].map((now) => beatCell([5_000], now)), ["█", "▆", "▃", "▁"]);
  assert.equal(beatCell([], 0), "▁");
});

test("the heartbeat tide: a beat enters bright at the right, steps left once a second and sinks", () => {
  const glyphs = (beats: number[], now: number) => beatTide(beats, now).map((cell) => cell.glyph).join("");
  const levels = (beats: number[], now: number) => beatTide(beats, now).map((cell) => cell.level);
  assert.equal(glyphs([], 9_000), "⣀⣀⣀⣀⣀⣀", "flat with no beats");
  assert.deepEqual(levels([], 9_000), [0, 0, 0, 0, 0, 0]);
  assert.equal(glyphs([9_000], 9_000), "⣀⣀⣀⣀⣀⣿", "a new beat is full height at the right edge");
  assert.equal(levels([9_000], 9_000)[5], 1, "and full colour");
  assert.equal(glyphs([9_000], 10_200), "⣀⣀⣀⣀⣿⣀", "a second later it is one cell left");
  assert.equal(glyphs([9_000], 11_000), "⣀⣀⣀⣶⣀⣀", "and lower");
  assert.equal(glyphs([9_000], 14_500), "⣤⣀⣀⣀⣀⣀", "at the left edge it is low");
  assert.equal(glyphs([9_000], 15_000), "⣀⣀⣀⣀⣀⣀", "after six seconds it has left");
  assert.equal(glyphs([9_000, 11_100], 11_100), "⣀⣀⣀⣶⣀⣿", "two beats stand apart");
  // The tide's text changes only when a second has passed since a beat: at most once a second for one beat.
  let last = glyphs([9_000], 9_000);
  let changes = 0;
  for (let now = 9_000; now < 16_000; now += 37) {
    const tide = glyphs([9_000], now);
    assert.equal([...tide].length, 6);
    if (tide !== last) changes++;
    last = tide;
  }
  assert.equal(changes, 6, "one step a second, six steps, then still");
  for (const level of levels([9_000], 11_000)) assert.ok(level >= 0 && level <= 1);
  assert.ok(levels([9_000], 11_000)[3] < 1 && levels([9_000], 11_000)[3] > 0, "a beat dims as it goes");
});

test("an agent's current action is the tool call with no result yet", () => {
  const entry = (message: object) => JSON.stringify({ type: "message", message });
  const asked = (id: string, name: string, args: object) => entry({ role: "assistant", content: [{ type: "text", text: "ok" }, { type: "toolCall", id, name, arguments: args }] });
  const answered = (id: string) => entry({ role: "toolResult", toolCallId: id, content: [] });
  assert.equal(currentAction([asked("1", "read", { path: "/repo/src/auth.ts" })].join("\n")), "reading auth.ts");
  assert.equal(currentAction([asked("1", "read", { path: "a.ts" }), answered("1"), asked("2", "bash", { command: "npm  test\n  --silent" })].join("\n")), "running npm test --silent");
  assert.equal(currentAction([asked("1", "edit", { path: "/x/schema.ts" })].join("\n")), "editing schema.ts");
  assert.equal(currentAction([asked("1", "bash", { command: "cd /repo && npm test" })].join("\n")), "running npm test");
  assert.equal(currentAction([asked("1", "web_explore", {})].join("\n")), "running web_explore");
  assert.equal(currentAction([asked("1", "read", { path: "/x/a.ts" }), answered("1")].join("\n")), "thinking · last read a.ts", "nothing is in flight");
  assert.equal(currentAction([asked("1", "read", { path: "a.ts" }), answered("1"), asked("2", "bash", { command: "cd /r && npm test" }), answered("2")].join("\n")), "thinking · last ran npm test");
  assert.equal(currentAction([asked("1", "write", { path: "/x/drawing.ts" }), answered("1")].join("\n")), "thinking · last edited drawing.ts");
  assert.equal(currentAction([asked("1", "web_explore", {}), answered("1")].join("\n")), "thinking · last ran web_explore");
  assert.equal(currentAction(answered("7")), undefined, "a result whose call is before the tail names nothing");
  assert.equal(currentAction(`{"type":"mess\n${asked("9", "read", { path: "b.ts" })}\n`), "reading b.ts", "a line cut in half is skipped");
  assert.equal(currentAction(""), undefined);
});

test("a queued agent names what it waits for, and a call's session has a fixed place", () => {
  assert.equal(queuedText({ key: "a", gen: 1, callId: "c", phase: "queued", queuedFor: { detail: "after writer" } }), "queued · after writer");
  assert.equal(queuedText({ key: "a", gen: 1, callId: "c", phase: "queued" }), "queued");
  assert.equal(sessionPath("/home/.pi/durable-subagents", "W1", "tasks:0", 2), "/home/.pi/durable-subagents/w/W1/x/tasks%3A0@2/session.jsonl");
});

const call = (over: Partial<AgentCall>): AgentCall => ({ key: "tasks:0", gen: 1, callId: "w/tasks:0@1", phase: "running", ...over });
const workflow = (over: Partial<Workflow>): Workflow => ({ wid: "w", status: "running", calls: [], ...over });

test("a call's state comes from its phase, its result and open questions", () => {
  const wf = workflow({ attention: [{ kind: "question", call: "w/ask@1" }, { kind: "conflict", call: "w/queued@1" }] });
  assert.equal(agentState(call({}), wf), "working");
  assert.equal(agentState(call({ phase: "queued", callId: "w/queued@1" }), wf), "queued");
  assert.equal(agentState(call({ callId: "w/ask@1" }), wf), "asking");
  assert.equal(agentState(call({ phase: "sealed", result: { status: "ok" } }), wf), "done");
  assert.equal(agentState(call({ phase: "sealed", result: { status: "failed" } }), wf), "failed");
  assert.equal(agentState(call({ phase: "sealed", callId: "w/ask@1" }), wf), "failed");
});

test("a follow-up replaces the call it continues", () => {
  const calls = [call({ gen: 1, phase: "sealed" }), call({ key: "tasks:1" }), call({ gen: 2 })];
  assert.deepEqual(latestCalls(calls).map((c) => `${c.key}@${c.gen}`), ["tasks:0@2", "tasks:1@1"]);
});

test("a workflow is live until it has ended and every call is sealed", () => {
  assert.equal(isLive(workflow({ calls: [call({})] })), true);
  assert.equal(isLive(workflow({ endedAt: 5, calls: [call({ phase: "sealed" })] })), false);
  assert.equal(isLive(workflow({ endedAt: 5, calls: [call({ phase: "sealed" }), call({ gen: 2 })] })), true);
});

test("the summary lists open states, then progress", () => {
  assert.equal(treeSummary(["working", "queued"]), "1 working · 1 queued · 0/2 done");
  assert.equal(treeSummary(["done", "done"]), "2 done");
  assert.equal(treeSummary(["done", "failed", "asking"]), "1 asking · 1 failed · 1/3 done");
});

test("each call finds the task its run gave it", () => {
  const tasks = { tasks: [{ agent: "scout", task: "first" }, { key: "auth", task: "second" }, { command: ["ls", "-la"] }] };
  assert.equal(taskOf(tasks, "tasks:0"), "first");
  assert.equal(taskOf(tasks, "auth"), "second");
  assert.equal(taskOf(tasks, "tasks:2"), "ls -la");
  assert.equal(taskOf(tasks, "tasks:9"), "");
  assert.equal(taskOf({ command: "cd /home/dev/work/shop && sleep 30 && gh pr checks 412" }, "x"), "sleep 30 && gh pr checks 412", "a command call's leading cd is left off");
  assert.equal(taskOf({ tasks: [{ command: "cd ~/w; make" }] }, "tasks:0"), "make");
  assert.equal(taskOf({ task: "cd into the repo && check it" }, "x"), "cd into the repo && check it", "an agent's task is prose and stays whole");
  assert.equal(taskOf({ chain: [{ task: "a" }, { task: "b" }] }, "chain:1"), "b");
  assert.equal(taskOf({ agent: "scout", task: "only" }, "anything"), "only");
  assert.equal(taskOf({ command: "make test" }, "x"), "make test");
});

test("model names drop the provider", () => {
  assert.equal(shortModel("claude-bridge/claude-sonnet-5-5"), "claude-sonnet-5-5");
  assert.equal(shortModel(undefined), "");
});

test("a setting named like a property every object has is reported, not read", () => {
  assert.deepEqual(parseTreeSettings('{"tree":{"toString":1}}').problems, ['"tree.toString" is not a setting']);
});
