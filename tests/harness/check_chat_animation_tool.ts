// The model's tool for chat animations (show_animation, chat-animation-tool-brief.md), on a fake pi:
//   - its description limits use to motion that makes a flow or a state clearer, at most 2 a turn;
//   - a refused spec returns one sentence per bad field, marked as an error, and shows nothing;
//   - at most 2 animations a run: a third call shows nothing and says why; agent_start resets the count;
//   - control codes, line breaks and tabs in the model's text never reach the terminal;
//   - the result tells the model what was shown, and a colour only for the kinds that draw it, which
//     are the kinds the schema's color names;
//   - the tool's own row draws the animation: it plays from landedAt, then holds; a result from an hour
//     ago draws its final frame; every row fits widths 8-160; the call itself draws no row;
//   - "chatAnimations": false in compact-tool-rows.json leaves the tool unregistered.
// Usage, from this folder: node --import ./register.mjs check_chat_animation_tool.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { drawAnimation } from "../../compact-tool-rows/chat-animation/draw.ts";
import { registerChatAnimationTool } from "../../compact-tool-rows/chat-animation/tool.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;

type Result = { content: { type: string; text: string }[]; details: { spec?: unknown; landedAt?: number } | undefined; isError?: boolean };
type Tool = {
  name: string;
  description: string;
  parameters: { properties?: Record<string, { enum?: string[]; description?: string }> };
  execute: (id: string, params: unknown, signal?: unknown, onUpdate?: unknown, ctx?: unknown) => Promise<Result>;
  renderCall: (args: unknown, theme: unknown, context: object) => { render(width: number): string[] };
  renderResult: (result: Result, options: object, theme: unknown, context: object) => { render(width: number): string[] };
};
function load(): { tool: Tool | undefined; emit: (name: string) => void } {
  let tool: Tool | undefined;
  const handlers = new Map<string, Function[]>();
  registerChatAnimationTool({
    registerTool: (definition: Tool) => (tool = definition),
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  } as never);
  return { tool, emit: (name) => handlers.get(name)?.forEach((fn) => fn({}, {})) };
}

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const text = (result: Result) => result.content.map((part) => part.text).join("");
const { tool, emit } = load();
if (!tool) throw new Error("show_animation was not registered");
if (tool.name !== "show_animation") failures.push(`the tool is named ${tool.name}`);
for (const words of ["only when", "clearer", "Do not use it to decorate", "At most 2", "celebrate only when the user"]) if (!tool.description.includes(words)) failures.push(`the description lacks "${words}"`);
for (const field of ["columns", "parts", "high", "crit", "title", "rows", "footer", "celebrate", "subtitle", "status", "kpis", "bar", "table", "chart", "events"]) if (!tool.parameters.properties?.[field]) failures.push(`the schema lacks ${field}`);
for (const kind of ["progress", "flow", "wave", "steps", "git", "meter", "sparkline", "tests", "diff", "agents", "kpi", "segments", "card", "dashboard"]) {
  if (!tool.parameters.properties?.kind?.enum?.includes(kind)) failures.push(`the schema does not offer the ${kind} kind`);
  if (!tool.description.includes(`(${kind})`)) failures.push(`the description does not name ${kind}`);
}

// A refused spec.
emit("agent_start");
const refused = await tool.execute("c1", { kind: "progress", label: "", value: 2, color: "pink" });
if (!refused.isError || !/^show_animation: .+; .+; .+\.$/.test(text(refused))) failures.push(`a refused spec: ${JSON.stringify(text(refused))}`);
if (refused.details?.spec) failures.push("a refused spec still carries a spec to draw");

// Two shown, the third capped; agent_start resets.
const SPEC = { kind: "progress", label: "Indexing the repo", value: 0.72 };
const first = await tool.execute("c2", SPEC);
const second = await tool.execute("c3", { kind: "progress", label: "Migrations", done: 3, total: 5 });
const third = await tool.execute("c4", SPEC);
if (first.isError || !text(first).startsWith('Shown: progress "Indexing the repo" at 72%')) failures.push(`the first result: ${JSON.stringify(text(first))}`);
if (!text(second).startsWith('Shown: progress "Migrations" at 3 of 5')) failures.push(`the second result: ${JSON.stringify(text(second))}`);
if (!third.isError || !text(third).includes("at most 2 animations a turn") || third.details?.spec) failures.push(`the third call: ${JSON.stringify(text(third))}`);
emit("agent_start");
const fourth = await tool.execute("c5", SPEC);
if (fourth.isError) failures.push(`after agent_start a call is refused: ${JSON.stringify(text(fourth))}`);
// What the model is told for the other kinds.
emit("agent_start");
const flow = await tool.execute("c6", { kind: "flow", nodes: ["edit", "test", "push"], color: "mdLink" });
const wave = await tool.execute("c7", { kind: "wave", shape: "comet", label: "Uploading" });
emit("agent_start");
const steps = await tool.execute("c8", { kind: "steps", steps: [{ title: "Bump", status: "done" }, { title: "Push", status: "active" }, { title: "Notes", status: "pending" }] });
const git = await tool.execute("c9", { kind: "git", op: "push", branch: "main", range: "1413b23..f79512c" });
emit("agent_start");
const meter = await tool.execute("c10", { kind: "meter", label: "Context", value: 680_000, max: 1_000_000, unit: "tokens" });
const sparkline = await tool.execute("c11", { kind: "sparkline", label: "Build time", values: [42, 40, 31], unit: "s" });
emit("agent_start");
const tests = await tool.execute("c12", { kind: "tests", passed: 41, failed: 2, skipped: 3, label: "auth suite" });
const diff = await tool.execute("c13", { kind: "diff", file: "auth.ts", added: 66, removed: 4 });
emit("agent_start");
const agents = await tool.execute("c14", { kind: "agents", agents: [{ role: "scout", state: "done" }, { role: "reviewer", state: "working" }, { role: "verifier", state: "working" }] });
const kpi = await tool.execute("c15", { kind: "kpi", columns: [{ label: "Revenue", value: 12_400, sub: "+8% week" }, { label: "Uptime", value: "99.98%" }], celebrate: true });
emit("agent_start");
const segments = await tool.execute("c16", { kind: "segments", label: "Disk", parts: [{ label: "logs", value: 30 }, { label: "db", value: 45 }], max: 100, high: 70, crit: 90, unit: "GB" });
emit("agent_start");
const dashboard = await tool.execute("c18", {
  kind: "dashboard",
  title: "SESSION",
  status: { label: "HIGH", token: "warning" },
  kpis: [{ label: "CONTEXT", value: 412_000 }, { label: "COST", value: "$4.82" }],
  table: { title: "TOOLS", rows: [{ label: "bash", value: 412 }, { label: "read", value: 188 }] },
  chart: { title: "CONTEXT", values: [40, 62, 75] },
});
const card = await tool.execute("c17", { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }, { label: "Size", value: "1.2 MB" }], footer: "shipped 14:02" });
for (const [result, want] of [
  [flow, 'Shown: flow edit → test → push (mdLink), 1.4 s, then still.'],
  [wave, 'Shown: wave comet "Uploading", 2.0 s, then still.'],
  [steps, "Shown: steps 1 done, 1 active, 1 pending, 1.2 s, then still."],
  [git, "Shown: git push main, ok, 1413b23..f79512c, 1.5 s, then still."],
  [meter, 'Shown: meter "Context" at 680K of 1.0M tokens (68%), 0.9 s, then still.'],
  [sparkline, 'Shown: sparkline "Build time", 3 values from 42 to 31 s, 0.9 s, then still.'],
  [tests, 'Shown: tests "auth suite" 41 passed, 2 failed, 3 skipped, 0.9 s, then still.'],
  [diff, "Shown: diff auth.ts +66 −4, 0.9 s, then still."],
  [agents, "Shown: agents scout done, reviewer working, verifier working, 2.4 s, then still."],
  [kpi, "Shown: kpi Revenue 12,400, Uptime 99.98%, with confetti, 2.5 s, then still."],
  [segments, 'Shown: segments "Disk" logs 30, db 45 of 100 GB (75%, past high), 1.0 s, then still.'],
  [card, 'Shown: card "Release 1.4", 2 rows, footer "shipped 14:02", 1.1 s, then still.'],
  [dashboard, 'Shown: dashboard "SESSION" HIGH, CONTEXT 412,000, COST $4.82, a table of 2 rows, a chart of 3 values, 1.4 s, then still.'],
] as const) {
  if (text(result) !== want) failures.push(`told ${JSON.stringify(text(result))}, want ${JSON.stringify(want)}`);
}

// A colour: accepted on every kind, told only where it is drawn.
{
  const columns = [{ label: "a", value: 1 }, { label: "b", value: 2 }];
  const named = (tool.parameters.properties?.color?.description ?? "").match(/[a-z]+/gi) ?? [];
  for (const spec of [
    { kind: "progress", label: "a", value: 0.5 },
    { kind: "flow", nodes: ["a", "b"] },
    { kind: "wave", shape: "comet", label: "a" },
    { kind: "steps", steps: [{ title: "a", status: "done" }, { title: "b", status: "active" }] },
    { kind: "git", op: "push", branch: "main" },
    { kind: "meter", label: "a", value: 1, max: 4 },
    { kind: "sparkline", label: "a", values: [1, 2] },
    { kind: "tests", passed: 4, failed: 1 },
    { kind: "diff", file: "a.ts", added: 3, removed: 1 },
    { kind: "agents", agents: [{ role: "scout", state: "working" }] },
    { kind: "kpi", columns },
    { kind: "segments", label: "a", parts: columns },
    { kind: "card", title: "a", rows: [{ label: "a", value: "b" }] },
    { kind: "dashboard", title: "a", kpis: columns, bar: { label: "a", parts: columns }, table: { title: "a", rows: columns }, chart: { title: "a", values: [1, 2] } },
  ]) {
    const colored = { ...spec, color: "error" };
    const draws = [300, 3_000].some((at) => drawAnimation(spec as never, at, 100, theme).join("\n") !== drawAnimation(colored as never, at, 100, theme).join("\n"));
    emit("agent_start");
    const told = await tool.execute("c19", colored);
    if (told.isError || text(told).includes("(error)") !== draws) failures.push(`${spec.kind} ${draws ? "draws" : "does not draw"} its colour; told ${JSON.stringify(text(told))}`);
    if (named.includes(spec.kind) !== draws) failures.push(`${spec.kind} ${draws ? "draws" : "does not draw"} its colour; the schema's color reads ${JSON.stringify(tool.parameters.properties?.color?.description)}`);
  }
}

// The row: no call row, then the animation playing from landedAt, then still.
let invalidations = 0;
const context = { state: {}, invalidate: () => invalidations++, isPartial: false, expanded: false, outputPad: 1, toolCallId: "c2" };
if (tool.renderCall(SPEC, theme, context).render(80).length !== 0) failures.push("the call draws a row of its own");
const landed = first.details?.landedAt ?? Number.NaN;
if (!Number.isFinite(landed)) failures.push("the result carries no landedAt");
const row = tool.renderResult(first, { expanded: false, isPartial: false }, theme, context);
const frames = new Set<string>();
for (let ms = 0; ms < 900; ms += 60) {
  clock = landed + ms;
  frames.add(row.render(80).join("\n"));
}
clock = landed + 900;
const still = row.render(80).join("\n");
clock = landed + 3_600_000;
if (frames.size < 3) failures.push(`the row barely moved: ${frames.size} frames`);
if (row.render(80).join("\n") !== still || !plain(still).includes("72%")) failures.push(`the row after an hour: ${JSON.stringify(plain(row.render(80).join("\n")))}`);
const restored = tool.renderResult(first, { expanded: false, isPartial: false }, theme, { ...context, state: {} }).render(80).join("\n");
if (restored !== still) failures.push("a restored row does not draw the final frame");
for (const at of [0, 450, 2_000]) {
  clock = landed + at;
  for (let width = 8; width <= 160; width++) {
    for (const line of tool.renderResult(first, { expanded: false, isPartial: false }, theme, { ...context, state: {} }).render(width)) {
      if (visibleWidth(line) > width) failures.push(`width ${width}: ${visibleWidth(line)} columns`);
    }
  }
}
const refusedRow = tool.renderResult(refused, { expanded: false, isPartial: false }, theme, context).render(80);
if (refusedRow.length !== 1 || !plain(refusedRow[0]).includes("not shown")) failures.push(`a refused call's row: ${JSON.stringify(refusedRow.map(plain))}`);

// Control codes, line breaks and tabs in the model's text never reach the terminal. A result saved with
// them still opens: playing, at rest and folded to one line.
const CODES = "\x1b[2J\r\n\t\x07";
const coded = { kind: "card", title: `Ship${CODES}it`, rows: Array.from({ length: 8 }, () => ({ label: `a${CODES}b`, value: "c" })), footer: `d${CODES}e` };
const codedSpecs = [
  coded,
  { kind: "progress", label: `Ship${CODES}it\x1b]52;c;QQ==\x07`, value: 0.5 },
  { kind: "flow", nodes: [`a${CODES}b`, "c"], label: `Ship${CODES}it` },
  { kind: "wave", shape: "ekg", label: `Ship${CODES}it` },
  { kind: "steps", steps: [{ title: `Ship${CODES}it`, status: "done" }, { title: "b", status: "pending" }] },
  { kind: "git", op: "push", branch: "main", range: `Ship${CODES}it` },
  { kind: "git", op: "rebase", branch: `Ship${CODES}it` },
  { kind: "meter", label: `Ship${CODES}it`, value: 1, max: 2, unit: "k\x1b[2J\t" },
  { kind: "sparkline", label: `Ship${CODES}it`, values: [1, 2], unit: "s\x1b[2J\t" },
  { kind: "tests", passed: 1, failed: 0, label: `Ship${CODES}it` },
  { kind: "diff", file: `Ship${CODES}it`, added: 1, removed: 0 },
  { kind: "agents", agents: [{ role: "scout", state: "done" }], label: `Ship${CODES}it` },
];
for (const spec of codedSpecs) {
  for (const [when, at] of [["playing", 450], ["at rest or folded", 3_600_000]] as const) {
    clock = landed + at;
    const saved = { content: [], details: { spec, landedAt: landed } };
    const drawn = tool.renderResult(saved, { expanded: false, isPartial: false }, theme, { ...context, state: {} }).render(120).map(plain);
    if (drawn.some((line) => /[\x00-\x1f\x7f-\x9f]/.test(line)) || (at > 450 && !drawn.join("\n").includes("Ship it"))) failures.push(`${spec.kind} with control codes, ${when}: ${JSON.stringify(drawn[0])}`);
  }
  const drawn = drawAnimation(spec as never, 3_000, 120, theme).map(plain);
  if (drawn.some((line) => /[\x00-\x1f\x7f-\x9f]/.test(line))) failures.push(`${spec.kind} with control codes, drawAnimation: ${JSON.stringify(drawn[0])}`);
}
// pi refuses arguments that do not fit the schema, and quotes them in several lines.
const misfit: Result = { content: [{ type: "text", text: `Validation failed for tool "show_animation":\n  - kind: must be equal to constant\n\nReceived arguments:\n{ "kind": "a\x9b2J" }` }], details: {}, isError: true };
const misfitRow = tool.renderResult(misfit, { expanded: false, isPartial: false }, theme, context).render(200).map(plain);
if (misfitRow.length !== 1 || !misfitRow[0].includes("Received arguments") || /[\x00-\x1f\x7f-\x9f]/.test(misfitRow[0])) failures.push(`arguments pi refused: ${JSON.stringify(misfitRow)}`);

// The setting that hides the tool: pi-tatui.json, else the old compact-tool-rows.json.
const home = process.env.PI_CODING_AGENT_DIR;
for (const { files, shown } of [
  { files: { "pi-tatui.json": false }, shown: false },
  { files: { "compact-tool-rows.json": false }, shown: false },
  { files: { "pi-tatui.json": true, "compact-tool-rows.json": false }, shown: true },
]) {
  const agentDir = mkdtempSync(join(tmpdir(), "chat-animation-tool-"));
  for (const [name, chatAnimations] of Object.entries(files)) writeFileSync(join(agentDir, name), JSON.stringify({ chatAnimations }));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  if (Boolean(load().tool) !== shown) failures.push(`${JSON.stringify(files)} ${shown ? "hides" : "still registers"} the tool`);
  rmSync(agentDir, { recursive: true });
}
if (home === undefined) delete process.env.PI_CODING_AGENT_DIR;
else process.env.PI_CODING_AGENT_DIR = home;

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · show_animation: refusals in sentences, 2 a turn, says what it showed; its row plays then holds; widths 8-160; the setting hides it`);
process.exit(failures.length ? 1 : 0);
