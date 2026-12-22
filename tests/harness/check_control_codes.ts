// Text that a tool, a file or a subagent wrote must not reach the terminal with its control codes: they
// can set the clipboard (OSC 52) or the title, or clear the screen. Each view gets text that holds one of
// each, and must draw the words around it and none of the codes. Views: a bash, read, grep, write, edit
// and web_explore row, closed and opened; a running row's live tail; a failed row's reason; the subagent
// tree, its opened panels and its finish lines; the workflow notice; the failed-compaction marker.
// Usage, from this folder: node --import ./register.mjs check_control_codes.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

/** `word` between codes: OSC 52 ended by BEL and by ST, a title, a clear, a C1 clear, a DCS, a bell, an OSC never ended. */
const hostile = (word: string) => `${word}a\x1b]52;c;QQ==\x07\x1b]52;c;QQ==\x1b\\\x1b]0;owned\x07\x1b[2J\x9b2J\x1bP1;2q\x1b\\\x07${word}b\x1b]52;c;QQ==`;
const now = Date.now();

const agentDir = mkdtempSync(join(tmpdir(), "check-control-codes-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
const call = (key: string, fields: object) => ({ key, gen: 1, callId: key, agent: "implementer", startedAt: now - 60_000, tools: 4, ...fields });
const workflow = {
  wid: "wf-codes",
  status: "running",
  startedAt: now - 60_000,
  attention: [{ kind: "question", call: "asking", text: hostile("question") }],
  calls: [
    call("done", { phase: "sealed", endedAt: now - 1_000, result: { status: "ok", output: hostile("output") } }),
    call("queued", { phase: "queued", startedAt: undefined, queuedFor: { detail: hostile("queue") } }),
    call("asking", { phase: "running" }),
    call("working", { phase: "running" }),
  ],
};
writeFileSync(join(packageDir, "status.mjs"), `process.stdout.write(${JSON.stringify(JSON.stringify(workflow))});\n`);
const sessionDir = join(agentDir, "dsa/w/wf-codes/x/working@1");
mkdirSync(sessionDir, { recursive: true });
const toolCall = { type: "toolCall", id: "t1", name: "bash", arguments: { command: hostile("action") } };
writeFileSync(join(sessionDir, "session.jsonl"), `${JSON.stringify({ message: { role: "assistant", content: [toolCall] } })}\n`);
writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ rows: { tail: true } }));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const piModule: any = await import("@earendil-works/pi-coding-agent");
const { default: compactToolRows } = await import("../../compact-tool-rows/index.ts");
const { default: rareStates } = await import("../../rare-states.ts");

const handlers = new Map<string, Function[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
const messageRenderers = new Map<string, Function>();
const entryRenderers = new Map<string, Function>();
const entries: { type: string; data: unknown }[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: () => {},
  registerShortcut: () => {},
  registerFlag: () => {},
  getFlag: () => undefined,
  registerTool: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
  registerEntryRenderer: (name: string, fn: Function) => entryRenderers.set(name, fn),
  registerMessageRenderer: (name: string, fn: Function) => messageRenderers.set(name, fn),
  appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
  sendMessage: () => {},
  getThinkingLevel: () => "high",
};
compactToolRows(pi);
rareStates(pi);
const tui: any = { requestRender: () => {}, terminal: { rows: 60, columns: 120 }, mode: "fullscreen" };
const ui: any = { theme, notify: () => {}, onTerminalInput: () => () => {}, setWidget: (_: string, factory?: Function) => factory?.(tui, theme), setStatus: () => {}, setWorkingMessage: () => {}, setWorkingIndicator: () => {}, setTitle: () => {}, setHiddenThinkingLabel: () => {} };
const ctx: any = { hasUI: true, ui, cwd: "/repo", model: { id: "m" }, sessionManager: { getBranch: () => [], getEntries: () => [], getSessionName: () => undefined }, getContextUsage: () => ({}) };
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start");

const text = (value: string) => ({ render: () => [value], invalidate() {} });
const own: Record<string, unknown> = {
  bash: piModule.createBashToolDefinition("/repo"),
  read: piModule.createReadToolDefinition("/repo"),
  grep: piModule.createGrepToolDefinition("/repo"),
  write: piModule.createWriteToolDefinition("/repo"),
  edit: piModule.createEditToolDefinition("/repo"),
  web_explore: { name: "web_explore", renderCall: () => text(""), renderResult: () => text("") },
  subagents: { name: "subagents", renderCall: () => text(""), renderResult: () => text("") },
};
let count = 0;
type Result = { text: string; details?: object; isError?: boolean; partial?: boolean };
/** A call through pi's own ToolExecutionComponent, and pi-tatui's view inside it. */
function run(tool: string, args: object, result?: Result) {
  const id = `call-${++count}`;
  emit("message_start", { message: { role: "user", content: [{ type: "text", text: "go" }] } });
  const message = { role: "assistant", content: [{ type: "toolCall", id, name: tool, arguments: args }] };
  emit("message_update", { message });
  emit("message_end", { message });
  const definition: any = resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => own[tool])();
  let view: any;
  const component = new piModule.ToolExecutionComponent(tool, id, args, {}, { ...definition, renderCall: (...given: unknown[]) => (view = definition.renderCall(...given)) }, tui, "/repo");
  component.setArgsComplete();
  emit("tool_execution_start", { toolCallId: id, toolName: tool, args });
  component.markExecutionStarted();
  if (result) component.updateResult({ content: [{ type: "text", text: result.text }], details: result.details, isError: result.isError ?? false, durationMs: 1_200 }, result.partial ?? false);
  return { component, click: (y: number) => view.handleMouse({ type: "click", button: "left", x: 6, y }) };
}

const failures: string[] = [];
let checked = 0;
/** What a drawn line may hold: colours, links pi-tatui makes, and shell-integration marks. */
const ALLOWED = /\x1b\[[0-9;:]*m|\x1b\](?:8;|133;)[^\x07\x1b]*(?:\x07|\x1b\\)/g;
function check(what: string, lines: readonly string[], ...words: string[]): void {
  checked++;
  const drawn = lines.join("\n").replace(ALLOWED, "");
  const code = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/.exec(drawn);
  if (code) failures.push(`${what}: draws a control code, ${JSON.stringify(drawn.slice(Math.max(0, code.index - 20), code.index + 20))}`);
  // Without its words a view would pass by drawing nothing.
  for (const word of words) if (!drawn.includes(word)) failures.push(`${what}: does not draw ${word}`);
}
const WIDTH = 160;

/** A tool's row, closed and opened. */
async function rows(what: string, tool: string, args: object, result: Result, closed: string[], opened: string[]): void {
  const { component, click } = run(tool, args, result);
  component.render(WIDTH);
  // A row that has just ended settles before it shows all its words.
  await new Promise((done) => setTimeout(done, 1_000));
  check(`${what}, closed`, component.render(WIDTH), ...closed);
  click(0);
  check(`${what}, opened`, component.render(WIDTH), ...opened);
}
await rows("bash", "bash", { command: `rg "${hostile("command")}" src` }, { text: hostile("stdout") }, ["commanda"], ["commanda", "stdouta", "stdoutb"]);
await rows("failed bash", "bash", { command: "make" }, { text: `Error: ${hostile("reason")}\n\nCommand exited with code 2`, isError: true }, ["reasona", "exit 2"], ["reasona", "reasonb"]);
await rows("read", "read", { path: `/repo/${hostile("path")}.txt` }, { text: hostile("content") }, ["patha"], ["patha", "contenta", "contentb"]);
await rows("read, code", "read", { path: "/repo/a.ts" }, { text: `const x = "${hostile("code")}";` }, ["a.ts"], ["codea", "codeb"]);
await rows("grep", "grep", { pattern: hostile("pattern"), path: "/repo" }, { text: `a.ts:1: ${hostile("match")}` }, ["patterna"], ["patterna", "matcha", "matchb"]);
await rows("write", "write", { path: "/repo/a.txt", content: hostile("written") }, { text: "ok" }, ["a.txt"], ["writtena", "writtenb"]);
await rows("edit", "edit", { path: "/repo/a.txt", edits: [{ oldText: "a", newText: "b" }] }, { text: "ok", details: { diff: `+1 ${hostile("diff")}` } }, ["a.txt"], ["diffa", "diffb"]);
await rows("web_explore", "web_explore", { query: hostile("query") }, { text: "raw", details: { terminalText: hostile("page") } }, ["querya"], ["querya", "pagea", "pageb"]);
{
  const { component, click } = run("bash", { command: "make" }, { text: `start\n10%\r${hostile("tail")}`, partial: true });
  component.render(WIDTH);
  await new Promise((done) => setTimeout(done, 700));
  check("running bash, live tail", component.render(WIDTH), "taila");
  click(0);
  check("running bash, opened", component.render(WIDTH), "taila", "tailb");
}
{
  const { component, click } = run("subagents", { action: "run", tasks: ["done", "queued", "asking", "working"].map((key) => ({ key, agent: "implementer", task: hostile("task") })) }, { text: "started", details: { wid: "wf-codes" } });
  const drawn = () => component.render(WIDTH) as string[];
  // Pi draws a blank line above the view, so a row of the view is one less than its line.
  const rowOf = (key: string) => drawn().slice(1).findIndex((line) => new RegExp(`[├└].*\\b${key}\\b`).test(line.replace(ALLOWED, "")));
  for (let waited = 0; rowOf("asking") < 0; waited += 50) {
    if (waited > 10_000) throw new Error(`the subagent tree never drew its calls: ${JSON.stringify(drawn())}`);
    await new Promise((done) => setTimeout(done, 50));
  }
  check("subagent tree", drawn(), "questiona", "actiona");
  for (const [key, ...words] of [["done", "implementer · done", "taska", "outputa", "outputb"], ["queued", "implementer · queued", "taska", "queuea"], ["asking", "implementer · asking", "taska", "questiona", "questionb"]]) {
    click(rowOf(key));
    check(`subagent panel, ${key}`, drawn(), ...words);
    click(rowOf(key));
  }
}
for (const [what, item] of [["question", { kind: "question", call: "asking", text: hostile("notice") }], ["finished", { kind: "finished", wid: "wf", text: `wf finished\n${hostile("notice")}` }]] as const) {
  const card = messageRenderers.get("dsa-attention")!({ details: { items: [item] } }, { expanded: true }, theme);
  check(`workflow notice, ${what}`, card.render(WIDTH), "noticea", "noticeb");
}
{
  emit("session_compact_failed", { errorMessage: hostile("overflow") });
  const entry = entries.at(-1);
  const marker = entry && entryRenderers.get(entry.type)?.({ data: entry.data, timestamp: new Date(now).toISOString() }, { expanded: false }, theme);
  check("failed compaction marker", marker?.render(WIDTH) ?? [], "overflowa");
}
emit("session_shutdown");
rmSync(agentDir, { recursive: true, force: true });

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${checked} views draw the words of text full of control codes and none of the codes`);
process.exit(failures.length ? 1 : 0);
