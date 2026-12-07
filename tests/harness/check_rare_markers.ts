// Check the rare markers of rare-states.ts that stay in the transcript (catalogue-decisions.md, option A):
// each is a custom entry (pi.appendEntry) drawn by an entry renderer, never sent to the model.
//   - model-switch-divider: /model fires thinking_level_select then model_select; one switch makes one
//     entry, labelled "<model> · <thinking>". Choosing the current model again makes none.
//   - branch-fork-marker: a /tree move (session_tree) makes one entry, "├─── branched from turn <n> ·
//     <k> earlier messages hidden", counted from the session tree. A move to the same leaf makes none.
//   - compaction-failed-row: session_compact_failed makes one entry, "✗ Compaction failed · <error or
//     aborted> · history kept", and the compacting row above the editor goes.
//   - Every marker lands in under 300 ms and is byte-identical from then on; an entry from a reopened
//     session is still on its first frame. No line is wider than 40, 80 or 120 columns. Nothing is
//     drawn above the editor for it.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_rare_markers.ts
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { performance } from "node:perf_hooks";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import rareStates from "../../rare-states.ts";

initTheme("nightingale");
const { theme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);

type Entry = { type: "custom"; customType: string; data?: unknown; id: string; parentId: string | null; timestamp: string };
const handlers = new Map<string, Function[]>();
const renderers = new Map<string, Function>();
const entries: Entry[] = [];
const pi: any = {
  on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]),
  registerCommand: () => {},
  events: { on: () => () => {} },
  registerEntryRenderer: (customType: string, renderer: Function) => renderers.set(customType, renderer),
  appendEntry: (customType: string, data?: unknown) =>
    entries.push({ type: "custom", customType, data, id: `e${entries.length}`, parentId: null, timestamp: new Date().toISOString() }),
};
rareStates(pi);
const widgets = new Map<string, any>();
const ui: any = { theme, setWidget: (key: string, factory: any) => (factory ? widgets.set(key, factory({ requestRender: () => {} }, theme)) : widgets.delete(key)) };
// A session tree: u1 a1 u2 a2 u3 a3 u4 a4, then u5 a5 on the branch the user leaves (/tree back to a4).
const tree = new Map<string, { id: string; parentId: string | null; type: string; message?: { role: string } }>();
let parentId: string | null = null;
for (let turn = 1; turn <= 5; turn++) {
  for (const role of ["user", "assistant"]) {
    const id = `${role[0]}${turn}`;
    tree.set(id, { id, parentId, type: "message", message: { role } });
    parentId = id;
  }
}
const sessionManager = {
  getBranch: (fromId: string) => {
    const path = [];
    for (let entry = tree.get(fromId); entry; entry = entry.parentId ? tree.get(entry.parentId) : undefined) path.unshift(entry);
    return path;
  },
};
const ctx: any = { hasUI: true, ui, model: { id: "claude-opus-5-5" }, thinkingLevel: "high", getContextUsage: () => undefined, sessionManager };
const fire = (name: string, event: unknown = {}) => handlers.get(name)?.forEach((f) => f(event, ctx));
const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
/** Draw `entry` as pi does, as if it were `ageMs` old. */
function draw(entry: Entry, ageMs: number, width: number): string[] {
  const renderer = renderers.get(entry.customType);
  assert.ok(renderer, `a renderer is registered for ${entry.customType}`);
  const aged = { ...entry, timestamp: new Date(Date.now() - ageMs).toISOString() };
  return renderer(aged, { expanded: false }, theme).render(width);
}
const aboveEditor = () => widgets.get("rare-states")?.render(80) ?? [];

/** Lands under 300 ms, then still; a reopened entry is still on frame one; fits every width. */
function checkMarker(entry: Entry, text: RegExp, what: string) {
  for (const width of [40, 80, 120]) {
    const rest = draw(entry, 2_000, width);
    assert.equal(rest.length, 1, `${what} is one line`);
    assert.ok(visibleWidth(rest[0]) <= width, `${what} is ${visibleWidth(rest[0])} wide at ${width}`);
    if (width >= 80) assert.match(plain(rest[0]), text, `${what} at ${width}: ${plain(rest[0])}`);
    for (let age = 0; age < 300; age += 20) {
      for (const line of draw(entry, age, width)) assert.ok(visibleWidth(line) <= width, `${what} at ${age} ms is too wide`);
    }
    for (const age of [290, 300, 1_000, 60_000]) assert.deepEqual(draw(entry, age, width), rest, `${what} is still at ${age} ms`);
    assert.deepEqual(draw(entry, 7 * 24 * 3_600_000, width), rest, `${what} from a reopened session is still on its first frame`);
  }
  assert.notDeepEqual(draw(entry, 60, 80), draw(entry, 2_000, 80), `${what} lands (it moves at 60 ms)`);
}

fire("session_start");

// model-switch-divider: one /model switch, which pi fires as two events.
fire("thinking_level_select", { level: "low" });
fire("model_select", { model: { id: "claude-sonnet-5-5" } });
await settle();
const models = entries.filter((e) => e.customType === "rare-states:model");
assert.equal(models.length, 1, `one switch makes one transcript entry (made ${models.length})`);
assert.deepEqual(aboveEditor(), [], "a switch draws nothing above the editor");
checkMarker(models[0], /claude-sonnet-5-5 · low/, "the model divider");

// Choosing the model already in use makes no entry.
fire("model_select", { model: { id: "claude-sonnet-5-5" } });
await settle();
assert.equal(entries.filter((e) => e.customType === "rare-states:model").length, 1, "the same model again makes no entry");

// A thinking change alone makes one entry.
fire("thinking_level_select", { level: "medium" });
await settle();
const second = entries.filter((e) => e.customType === "rare-states:model")[1];
assert.ok(second, "a thinking change alone makes an entry");
assert.match(plain(draw(second, 2_000, 80)[0]), /claude-sonnet-5-5 · medium/);

// branch-fork-marker: /tree from a5 back to a4 leaves u5 and a5 on the other branch.
fire("session_tree", { newLeafId: "a4", oldLeafId: "a5" });
await settle();
const branches = entries.filter((e) => e.customType === "rare-states:branch");
assert.equal(branches.length, 1, `a move in the tree makes one transcript entry (made ${branches.length})`);
assert.deepEqual(aboveEditor(), [], "a move in the tree draws nothing above the editor");
checkMarker(branches[0], /├─── branched from turn 4 · 2 earlier messages hidden/, "the branch marker");

// A move that ends where it started makes no entry.
fire("session_tree", { newLeafId: "a4", oldLeafId: "a4" });
await settle();
assert.equal(entries.filter((e) => e.customType === "rare-states:branch").length, 1, "no move, no entry");

// compaction-failed-row: the compacting row goes, and the failure stays in the transcript.
fire("session_before_compact", { reason: "threshold", preparation: { tokensBefore: 120_000 } });
fire("session_compact_failed", { reason: "threshold", errorMessage: " provider timeout " });
await settle();
let failures = entries.filter((e) => e.customType === "rare-states:compaction-failed");
assert.equal(failures.length, 1, `a failed compaction makes one transcript entry (made ${failures.length})`);
assert.deepEqual(aboveEditor(), [], "a failed compaction leaves nothing above the editor");
checkMarker(failures[0], /✗ Compaction failed · provider timeout · history kept/, "the compaction failure");
fire("session_compact_failed", { reason: "manual", aborted: true });
failures = entries.filter((e) => e.customType === "rare-states:compaction-failed");
assert.match(plain(draw(failures[1], 2_000, 80)[0]), /✗ Compaction failed · aborted · history kept/);

// Frame cost of a landing divider at 120 columns.
const costs: number[] = [];
for (let i = 0; i < 2_000; i++) {
  const start = performance.now();
  draw(models[0], i % 300, 120);
  costs.push(performance.now() - start);
}
costs.sort((a, b) => a - b);
const p95 = costs[Math.floor(costs.length * 0.95)];
assert.ok(p95 < 8, `a marker costs ${p95.toFixed(3)} ms at p95`);

console.log(`ok · markers land once in the transcript, under 300 ms, then hold still (p95 ${p95.toFixed(3)} ms)`);
fire("session_shutdown");
process.exit(0);
