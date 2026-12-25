// What `pi-durable-subagents status <wid> --json` reports, reduced to what the tree shows.
import { withoutLeadingCd } from "./format.ts";

export type AgentCall = {
  key: string;
  gen: number;
  callId: string;
  agent?: string;
  phase: string;
  startedAt?: number;
  endedAt?: number;
  model?: string;
  tools?: number;
  /** When the call last did anything, as the orchestrator's journal has it. */
  lastActivity?: number;
  queuedFor?: { detail?: string };
  result?: { status: string; output?: string };
};

export type Workflow = {
  wid: string;
  /** The name the run was given, when it was given one. */
  name?: string;
  status: string;
  startedAt?: number;
  endedAt?: number;
  calls: AgentCall[];
  attention?: { kind: string; call?: string; text?: string }[];
};

export type AgentState = "queued" | "working" | "asking" | "done" | "failed";

/** One row per call key: a follow-up (a later generation) replaces the call it continues. */
export function latestCalls(calls: AgentCall[]): AgentCall[] {
  const latest = new Map<string, AgentCall>();
  for (const call of calls) {
    const seen = latest.get(call.key);
    if (!seen || call.gen >= seen.gen) latest.set(call.key, call);
  }
  return [...latest.values()];
}

export function agentState(call: AgentCall, workflow: Workflow): AgentState {
  if (call.phase === "sealed") return call.result?.status === "ok" ? "done" : "failed";
  if (workflow.attention?.some((item) => item.kind === "question" && item.call === call.callId)) return "asking";
  return call.phase === "queued" ? "queued" : "working";
}

/** True while the workflow can still change, so its tree must be refreshed. */
export function isLive(workflow: Workflow): boolean {
  return workflow.endedAt === undefined || workflow.calls.some((call) => call.phase !== "sealed");
}

/**
 * "1 working · 1 queued · 0/2 done", or "2 done" once nothing is left. `short`, for a narrow pane,
 * names only the states that need the user: "1 asking · 1 failed · 2/5 done".
 */
export function treeSummary(states: AgentState[], short = false): string {
  const count = (state: AgentState) => states.filter((s) => s === state).length;
  const done = count("done");
  const open = (short ? (["asking", "failed"] as const) : (["working", "asking", "queued", "failed"] as const)).flatMap((state) =>
    count(state) ? [`${count(state)} ${state}`] : [],
  );
  if (done === states.length) return `${done} done`;
  return [...open, `${done}/${states.length} done`].join(" · ");
}

export const FOLDED_KINDS = ["glyphs", "counts", "blocks"] as const;
export const ASKING_KINDS = ["pill", "plain"] as const;
export const HEARTBEAT_KINDS = ["cell", "tide", "none"] as const;
export const GLYPH_KINDS = ["wave", "spinner"] as const;

/** How the tree is drawn. Each field picks one of the drawings that share a place. */
export type TreeSettings = {
  /** A folded tree's header: one glyph for each agent, one count for each state, or half-block cells. */
  foldedHeader: (typeof FOLDED_KINDS)[number];
  /** An agent that asks a question: a pill with the question under it, or the question on the agent's row. */
  asking: (typeof ASKING_KINDS)[number];
  /** A working agent's activity beside its text: one cell, a six-cell tide of recent beats, or nothing. */
  heartbeat: (typeof HEARTBEAT_KINDS)[number];
  /** A working agent's marker: a four-cell wave whose shape is the agent's own, or a one-cell spinner. */
  glyph: (typeof GLYPH_KINDS)[number];
  /** While other agents still run, the finished ones share one row. Off by default: the row opens only by a click. */
  foldFinished: boolean;
};

/** The wave already shows activity, so no heartbeat stands beside it by default. */
export const DEFAULT_TREE_SETTINGS: TreeSettings = { foldedHeader: "glyphs", asking: "pill", heartbeat: "none", glyph: "wave", foldFinished: false };

/** Read `{ "tree": { ... } }` from the settings file's text. A wrong entry keeps its default and is reported. */
export function parseTreeSettings(source: string): { tree: TreeSettings; problems: string[] } {
  const tree = { ...DEFAULT_TREE_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(source) as { tree?: unknown } | null)?.tree;
  } catch {
    return { tree, problems: [] }; // The colour settings report a file that is not JSON.
  }
  if (entries === undefined) return { tree, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { tree, problems: ['"tree" must be an object'] };
  const choices: Record<string, readonly unknown[]> = { foldedHeader: FOLDED_KINDS, asking: ASKING_KINDS, heartbeat: HEARTBEAT_KINDS, glyph: GLYPH_KINDS, foldFinished: [true, false] };
  for (const [key, value] of Object.entries(entries)) {
    if (!Object.hasOwn(choices, key)) problems.push(`"tree.${key}" is not a setting`);
    else if (!choices[key].includes(value)) problems.push(`"tree.${key}" must be one of ${choices[key].map((choice) => JSON.stringify(choice)).join(", ")}`);
    else (tree as Record<string, unknown>)[key] = value;
  }
  return { tree, problems };
}

/** The order states are counted in on a folded header. */
export const COUNTED_STATES: AgentState[] = ["done", "working", "asking", "failed", "queued"];

export function stateCounts(states: AgentState[]): Record<AgentState, number> {
  const counts: Record<AgentState, number> = { done: 0, working: 0, asking: 0, failed: 0, queued: 0 };
  for (const state of states) counts[state]++;
  return counts;
}

/** "3/8 finished": done and failed agents out of all. */
export function finishedSummary(states: AgentState[]): string {
  return `${states.filter((state) => state === "done" || state === "failed").length}/${states.length} finished`;
}

/** One row of an unfolded tree: an agent by its place in the workflow, or the finished agents together. */
export type TreeRow = { kind: "agent"; index: number } | { kind: "finished"; count: number };

/** Fewer finished agents than this keep their own rows: one row for one agent saves nothing. */
const FOLD_FROM = 2;

/**
 * The rows to draw. While some agent is not done, the done ones share one row at the top, unless
 * `finishedOpen`. Each agent keeps its place in the workflow as its index, whatever is folded.
 */
export function treeRows(states: AgentState[], foldFinished: boolean, finishedOpen: boolean): TreeRow[] {
  const agents = states.map((_, index): TreeRow => ({ kind: "agent", index }));
  const done = states.filter((state) => state === "done").length;
  if (!foldFinished || finishedOpen || done < FOLD_FROM || done === states.length) return agents;
  return [{ kind: "finished", count: done }, ...agents.filter((row) => row.kind === "agent" && states[row.index] !== "done")];
}

/** What has been seen of one agent across status polls. */
export type AgentPulse = {
  tools: number;
  /** The count before it last rose, so only the digits that changed light up. */
  toolsBefore: number;
  lastActivity: number | undefined;
  /** When the tool count was last seen to rise. Undefined until it has changed while watched. */
  countChangedAt: number | undefined;
  /** When each recent beat was seen, oldest first. */
  beats: number[];
};

const BEATS_KEPT = 8;

/**
 * Take one status poll of an agent. The first sight is a baseline: it is not a change, so a tree
 * restored or reloaded does not flash. A poll comes every two seconds, so tool calls between two
 * polls make one beat.
 */
export function observeAgent(previous: AgentPulse | undefined, call: AgentCall, now: number): AgentPulse {
  const tools = call.tools ?? 0;
  if (!previous) return { tools, toolsBefore: tools, lastActivity: call.lastActivity, countChangedAt: undefined, beats: [] };
  const counted = tools > previous.tools;
  const active = counted || (call.lastActivity !== undefined && call.lastActivity !== previous.lastActivity);
  return {
    tools,
    toolsBefore: counted ? previous.tools : previous.toolsBefore,
    lastActivity: call.lastActivity,
    countChangedAt: counted ? now : previous.countChangedAt,
    beats: active ? [...previous.beats, now].slice(-BEATS_KEPT) : previous.beats,
  };
}

/** "3 calls", "1 call". */
export function callCount(tools: number): string {
  return `${tools} call${tools === 1 ? "" : "s"}`;
}

/**
 * Which digits of the count in `after` differ from the count in `before`, with the two numbers
 * set against each other's last digit: "19 calls" to "20 calls" changes two digits, "1 call" to
 * "2 calls" one. The words never count as changed.
 */
export function changedCells(before: string, after: string): boolean[] {
  const old = before.match(/\d+/)?.[0] ?? "";
  const start = after.search(/\d/);
  const digits = after.match(/\d+/)?.[0] ?? "";
  const aligned = old.padStart(digits.length).slice(-digits.length);
  return [...after].map((_, index) => index >= start && index < start + digits.length && start >= 0 && digits[index - start] !== aligned[index - start]);
}

const BEAT_DECAY_MS = 700;
/** After this long a beat has no height left, and a redraw for it can stop. */
export const BEAT_ENDS_MS = 2_000;

/** How high the heartbeat cell stands, from 1 just after a beat to 0 two seconds later. */
export function beatLevel(beats: number[], now: number): number {
  const since = now - (beats.at(-1) ?? -Infinity);
  return since >= BEAT_ENDS_MS ? 0 : Math.exp(-Math.max(0, since) / BEAT_DECAY_MS);
}

const EIGHTHS_UP = "▁▂▃▄▅▆▇█";

/** The one-cell heartbeat: a low bar at rest that jumps on a beat and sinks back. */
export function beatCell(beats: number[], now: number): string {
  return EIGHTHS_UP[Math.round(beatLevel(beats, now) * 7)];
}

export const TIDE_CELLS = 6;
const TIDE_STEP_MS = 1_000;
const TIDE_HEIGHTS = [4, 4, 3, 3, 2, 2];
const FILLED_ROWS = "⣀⣤⣶⣿";

/** Beats enter full height at the right, step left once a second and sink; `level` 0-1 is for colour. */
export function beatTide(beats: number[], now: number): { glyph: string; level: number }[] {
  const heights = new Array<number>(TIDE_CELLS).fill(1);
  for (const beat of beats) {
    const step = Math.floor((now - beat) / TIDE_STEP_MS);
    if (step < 0 || step >= TIDE_CELLS) continue;
    const cell = TIDE_CELLS - 1 - step;
    heights[cell] = Math.max(heights[cell], TIDE_HEIGHTS[step]);
  }
  return heights.map((height) => ({ glyph: FILLED_ROWS[height - 1], level: (height - 1) / 3 }));
}

type SessionToolCall = { id?: string; type?: string; name?: string; arguments?: Record<string, unknown> };

/** "reading auth.ts", "editing auth.ts", "running npm test", "running <tool>"; in the past tense once `done`. */
function toolAction(tool: SessionToolCall & { name: string }, done: boolean): string {
  const given = tool.arguments ?? {};
  const file = String(given.path ?? given.file_path ?? "").split("/").pop() ?? "";
  const [read, edited, ran] = done ? ["read", "edited", "ran"] : ["reading", "editing", "running"];
  if (tool.name === "read") return `${read} ${file}`.trimEnd();
  if (tool.name === "edit" || tool.name === "write") return `${edited} ${file}`.trimEnd();
  if (tool.name === "bash") return `${ran} ${withoutLeadingCd(String(given.command ?? "").replace(/\s+/g, " ").trim())}`.trimEnd();
  return `${ran} ${tool.name}`;
}

const THINKING_LAST = "thinking · last ";

/** An action as a narrow row says it: "thinking · last ran npm test" is "thinking · ran npm test". */
export function narrowAction(action: string): string;
export function narrowAction(action: string | undefined): string | undefined;
export function narrowAction(action: string | undefined): string | undefined {
  return action?.startsWith(THINKING_LAST) ? `thinking · ${action.slice(THINKING_LAST.length)}` : action;
}

/**
 * What an agent is doing now, from the end of its session file: the tool call that has no result
 * yet, as "reading auth.ts", "editing auth.ts", "running npm test" or "running <tool>". With none in
 * flight, the model is thinking: "thinking · last ran npm test", from the last call that got its
 * result. Undefined when the tail holds no tool call at all. A first line cut in half by reading only
 * the file's end is skipped.
 */
export function currentAction(sessionTail: string): string | undefined {
  const open = new Map<string, SessionToolCall>();
  let closed: SessionToolCall | undefined;
  for (const line of sessionTail.split("\n")) {
    let message: { role?: string; content?: unknown; toolCallId?: string } | undefined;
    try {
      message = (JSON.parse(line) as { message?: typeof message }).message;
    } catch {
      continue;
    }
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      for (const part of message.content as SessionToolCall[]) if (part.type === "toolCall" && part.id) open.set(part.id, part);
    } else if (message?.role === "toolResult" && message.toolCallId) {
      closed = open.get(message.toolCallId) ?? closed;
      open.delete(message.toolCallId);
    }
  }
  const tool = [...open.values()].at(-1);
  if (tool?.name) return toolAction({ ...tool, name: tool.name }, false);
  if (open.size === 0 && closed?.name) return `${THINKING_LAST}${toolAction({ ...closed, name: closed.name }, true)}`;
  return undefined;
}

/** Where pi-durable-subagents keeps one call's session, under its state folder. */
export function sessionPath(home: string, wid: string, key: string, gen: number): string {
  return `${home}/w/${wid}/x/${encodeURIComponent(key)}@${gen}/session.jsonl`;
}

/** Whether the run gave this key, as against `tasks:<n>` or `chain:<n>`, the names the CLI makes up. */
export const isExplicitKey = (key: string): boolean => !/^(tasks|chain):\d+$/.test(key);

/**
 * What a workflow with no name is called: the keys the run gave its calls, else its one call's agent,
 * "2 delegates" when all calls share one agent, or "3 calls". Undefined when there are no calls.
 */
export function unnamedWorkflow(calls: AgentCall[]): string | undefined {
  if (calls.length === 0) return undefined;
  const explicit = calls.map((call) => call.key).filter(isExplicitKey);
  if (explicit.length > 0) return explicit.join(", ");
  const agents = new Set(calls.map((call) => call.agent ?? "command"));
  if (calls.length === 1) return [...agents][0];
  return agents.size === 1 ? `${calls.length} ${[...agents][0]}s` : `${calls.length} calls`;
}

/** "queued · after writer", or "queued" when the orchestrator gives no reason. */
export function queuedText(call: AgentCall): string {
  const why = call.queuedFor?.detail?.trim();
  return why ? `queued · ${why}` : "queued";
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(" ") : "";

/** The task (or command) the `subagents` run call gave to the call with this key. */
export function taskOf(args: Record<string, unknown>, key: string): string {
  const form = Array.isArray(args.tasks) ? "tasks" : Array.isArray(args.chain) ? "chain" : undefined;
  if (!form) return text(args.task) || withoutLeadingCd(text(args.command));
  const steps = args[form] as Record<string, unknown>[];
  const step = steps.find((candidate, index) => (candidate?.key ?? `${form}:${index}`) === key);
  return text(step?.task) || withoutLeadingCd(text(step?.command));
}

/** "claude-bridge/claude-sonnet-5-5" -> "claude-sonnet-5-5". */
export function shortModel(model: string | undefined): string {
  return (model ?? "").split("/").pop() ?? "";
}
