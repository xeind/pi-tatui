// Check: a finished subagent tree keeps its cached lines while another workflow's tree animates.
// Before workflow versions, every frame of a live workflow redrew every tree on screen.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_finished_tree_cache.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import extension from "../../compact-tool-rows/index.ts";

const AGENTS = 4;
const WIDTH = 120;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// A stand-in for the pi-durable-subagents status command: one finished workflow, one running.
const agentDir = mkdtempSync(join(tmpdir(), "check-finished-tree-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(
  join(packageDir, "status.mjs"),
  `const wid = process.argv[3];
const now = Date.now();
const finished = wid === "wf-finished";
const calls = Array.from({ length: ${AGENTS} }, (_, index) => finished
  ? { key: "tasks:" + index, gen: 1, callId: "z" + index, agent: "delegate", phase: "sealed", startedAt: now - 90000, endedAt: now - 80000, result: { status: "ok" } }
  : { key: "tasks:" + index, gen: 1, callId: "s" + index, agent: "delegate", phase: "running", startedAt: now - 60000, tools: index });
console.log(JSON.stringify(finished
  ? { wid, status: "done", startedAt: now - 90000, endedAt: now - 80000, calls }
  : { wid, status: "running", startedAt: now - 60000, calls }));
`,
);
process.env.PI_CODING_AGENT_DIR = agentDir;
initTheme("nightingale");
const piTheme = (globalThis as any)[Symbol.for("@earendil-works/pi-coding-agent:theme")];

const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
};
extension(pi);
const ctx: any = {
  hasUI: true,
  cwd: "/tmp",
  ui: { theme: piTheme, onTerminalInput: () => () => {}, setWidget: () => {}, notify: () => {}, setTitle: () => {} },
  sessionManager: { getBranch: () => [], getSessionName: () => undefined },
};
handlers.get("session_start")?.forEach((fn) => fn({}, ctx));
const text = (value: string) => ({ render: () => value.split("\n"), invalidate() {} });
const base = () => ({ renderCall: () => text("subagents run"), renderResult: (r: any) => text(`started workflow ${r.details.wid}`) });
const renderer = resolvers.reduceRight((next, resolver) => () => resolver("subagents", next), base)();
const tasks = Array.from({ length: AGENTS }, (_, index) => ({ agent: "delegate", task: `Task ${index}.` }));

function tree(id: string, wid: string): any {
  let view: any;
  const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => view?.invalidate() };
  view = renderer.renderCall({ action: "run", tasks }, piTheme, context);
  renderer.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, piTheme, context);
  return view;
}
const live = tree("live", "wf-live");
const finished = tree("finished", "wf-finished");
await sleep(2_500);
assert.ok(live.render(WIDTH).length >= AGENTS, "the live tree is drawn");
assert.ok(finished.render(WIDTH).length >= AGENTS, "the finished tree is drawn");

let finishedRedraws = 0;
let liveRedraws = 0;
let finishedLast = finished.render(WIDTH);
let liveLast = live.render(WIDTH);
for (let index = 0; index < 40; index++) {
  await sleep(45);
  const finishedNow = finished.render(WIDTH);
  const liveNow = live.render(WIDTH);
  if (finishedNow !== finishedLast) finishedRedraws++;
  if (liveNow !== liveLast) liveRedraws++;
  finishedLast = finishedNow;
  liveLast = liveNow;
}
assert.ok(liveRedraws > 20, `the live tree animates (${liveRedraws}/40 frames redrawn)`);
assert.equal(finishedRedraws, 0, "the finished tree keeps its cached lines");
console.log(`ok · beside a live tree that redrew on ${liveRedraws}/40 frames, the finished tree redrew on none`);
rmSync(agentDir, { recursive: true, force: true });
process.exit(0);
