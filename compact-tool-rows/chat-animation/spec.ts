// What a chat animation is: a small JSON spec, checked field by field. A refused spec gets one short
// sentence per field, which a model can read and act on. Pure.
import { ROLE_WAVES } from "../breathing-waves.ts";
import { WAVE_SHAPES } from "../wave-format.ts";

/** The theme tokens an animation may be coloured with: nothing else carries colour. */
export const COLOR_TOKENS = ["accent", "mdLink", "success", "warning", "error", "muted", "dim", "text"] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
/** No animation plays longer than this; then it holds its final frame. */
export const PLAY_MAX_MS = 3_000;
export const KINDS = ["progress", "flow", "wave", "steps", "git", "meter", "sparkline", "tests", "diff", "agents"] as const;
export const GIT_OPS = ["push", "pull", "commit", "merge", "branch", "rebase"] as const;
export const GIT_RESULTS = ["ok", "rejected", "conflict"] as const;
/** The waves a `wave` may take: pi-tatui's row shapes, and the border's comet wake and ekg. */
export const WAVE_NAMES = [...WAVE_SHAPES.map((shape) => shape.name), "comet wake", "ekg"];
export const STEP_STATUSES = ["done", "active", "pending", "failed", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];
/** The roles an `agents` rail may name: the subagent roles that have a breathing wave of their own. */
export const AGENT_ROLES = ROLE_WAVES.map((wave) => wave.name);
export const AGENT_STATES = ["working", "done", "failed", "asking", "queued"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

/** A bar filling to `value`, or pips lighting to `done` of `total`. */
export type ProgressSpec = { kind: "progress"; label: string; value?: number; done?: number; total?: number; color?: ColorToken };
/** Nodes a pulse travels along, each lighting as it is reached. */
export type FlowSpec = { kind: "flow"; nodes: string[]; label?: string; color?: ColorToken };
/** One of pi-tatui's waves beside a label. */
export type WaveSpec = { kind: "wave"; shape: string; label: string; cells?: number; durationMs?: number; color?: ColorToken };
/** A short checklist whose marks land one by one. */
export type StepsSpec = { kind: "steps"; steps: { title: string; status: StepStatus }[]; label?: string; color?: ColorToken };
/** pi-tatui's git diagram: the wire runs, then lands as the result. */
export type GitSpec = { kind: "git"; op: (typeof GIT_OPS)[number]; branch?: string; result?: (typeof GIT_RESULTS)[number]; range?: string };
/** A share of a limit, turning to the warning colour past `warnAt`. */
export type MeterSpec = { kind: "meter"; label: string; value: number; max: number; unit?: string; warnAt?: number };
/** How a number moved: the values come in from the right, newest last. */
export type SparklineSpec = { kind: "sparkline"; label: string; values: number[]; unit?: string; color?: ColorToken };
/** A test run's result: a ribbon of passes, failures and skips. */
export type TestsSpec = { kind: "tests"; passed: number; failed: number; skipped?: number; label?: string };
/** How large a change to one file is: its counts and the diff bar. */
export type DiffSpec = { kind: "diff"; file: string; added: number; removed: number };
/** A team of subagents, one rail each: a working agent breathes its role's wave. */
export type AgentsSpec = { kind: "agents"; agents: { role: string; state: AgentState }[]; label?: string; color?: ColorToken };
export type ChatAnimationSpec = ProgressSpec | FlowSpec | WaveSpec | StepsSpec | GitSpec | MeterSpec | SparklineSpec | TestsSpec | DiffSpec | AgentsSpec;

const LABEL_MAX = 40;
const PIPS_MAX = 20;
const NODE_MAX = 12;
const UNIT_MAX = 8;
const FILE_MAX = 60;
const AGENTS_MAX = 8;

/** `input` as a spec, or the reasons it is refused. */
export function validateSpec(input: unknown): { spec: ChatAnimationSpec } | { errors: string[] } {
  const errors: string[] = [];
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const text = (key: string, max: number, required = true) => {
    const value = o[key];
    if (value === undefined && !required) return;
    if (typeof value !== "string" || !value.trim()) errors.push(`${key} must be a non-empty string`);
    else if ([...value].length > max) errors.push(`${key} has ${[...value].length} characters; at most ${max}`);
  };
  const whole = (key: string, min: number, max: number) => {
    const value = o[key];
    if (value !== undefined && !(Number.isInteger(value) && (value as number) >= min && (value as number) <= max)) errors.push(`${key} must be a whole number from ${min} to ${max}`);
  };
  const count = (key: string, required = true) => {
    const value = o[key];
    if (value === undefined && !required) return;
    if (!(Number.isInteger(value) && (value as number) >= 0)) errors.push(`${key} must be a whole number, 0 or more`);
  };
  if (o.color !== undefined && !COLOR_TOKENS.includes(o.color as ColorToken)) errors.push(`color must be one of ${COLOR_TOKENS.join(", ")}`);
  switch (o.kind) {
    case "progress": {
      text("label", LABEL_MAX);
      if (o.value === undefined && o.total === undefined) errors.push("give value (0 to 1), or done and total");
      if (o.value !== undefined && !(typeof o.value === "number" && o.value >= 0 && o.value <= 1)) errors.push("value must be a number from 0 to 1");
      if (o.total !== undefined) {
        whole("total", 1, PIPS_MAX);
        if (o.done === undefined) errors.push("done must be given with total");
        else whole("done", 0, Number.isInteger(o.total) ? (o.total as number) : PIPS_MAX);
      }
      break;
    }
    case "flow":
      if (!Array.isArray(o.nodes) || o.nodes.length < 2 || o.nodes.length > 5) errors.push("nodes must list 2 to 5 names");
      else o.nodes.forEach((node, i) => (typeof node !== "string" || !node.trim() || [...node].length > NODE_MAX) && errors.push(`nodes[${i}] must be 1 to ${NODE_MAX} characters`));
      text("label", LABEL_MAX, false);
      break;
    case "wave":
      if (!WAVE_NAMES.includes(o.shape as string)) errors.push(`shape must be one of ${WAVE_NAMES.join(", ")}`);
      text("label", LABEL_MAX);
      whole("cells", 4, 16);
      if (o.durationMs !== undefined && !(typeof o.durationMs === "number" && o.durationMs >= 500 && o.durationMs <= PLAY_MAX_MS)) errors.push(`durationMs must be from 500 to ${PLAY_MAX_MS}`);
      break;
    case "steps":
      if (!Array.isArray(o.steps) || o.steps.length < 2 || o.steps.length > 6) errors.push("steps must list 2 to 6 steps");
      else
        o.steps.forEach((entry, i) => {
          const step = (typeof entry === "object" && entry !== null ? entry : {}) as { title?: unknown; status?: unknown };
          if (typeof step.title !== "string" || !step.title.trim() || [...step.title].length > LABEL_MAX) errors.push(`steps[${i}].title must be 1 to ${LABEL_MAX} characters`);
          if (!STEP_STATUSES.includes(step.status as StepStatus)) errors.push(`steps[${i}].status must be ${STEP_STATUSES.slice(0, -1).join(", ")} or ${STEP_STATUSES.at(-1)}`);
        });
      text("label", LABEL_MAX, false);
      break;
    case "git":
      if (!GIT_OPS.includes(o.op as GitSpec["op"])) errors.push(`op must be ${GIT_OPS.slice(0, -1).join(", ")} or ${GIT_OPS.at(-1)}`);
      // A commit happens on the branch in hand; every other op names one.
      text("branch", LABEL_MAX, o.op !== "commit");
      if (o.result !== undefined && !GIT_RESULTS.includes(o.result as NonNullable<GitSpec["result"]>)) errors.push(`result must be ${GIT_RESULTS.slice(0, -1).join(", ")} or ${GIT_RESULTS.at(-1)}`);
      text("range", LABEL_MAX, false);
      break;
    case "meter":
      text("label", LABEL_MAX);
      if (!(typeof o.max === "number" && o.max > 0)) errors.push("max must be a number above 0");
      else if (!(typeof o.value === "number" && o.value >= 0 && o.value <= o.max)) errors.push("value must be a number from 0 to max");
      text("unit", UNIT_MAX, false);
      if (o.warnAt !== undefined && !(typeof o.warnAt === "number" && o.warnAt > 0 && o.warnAt <= 1)) errors.push("warnAt must be a share above 0, up to 1");
      break;
    case "sparkline":
      text("label", LABEL_MAX);
      if (!Array.isArray(o.values) || o.values.length < 2 || o.values.length > 40 || !o.values.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0))
        errors.push("values must list 2 to 40 numbers, none below 0");
      text("unit", UNIT_MAX, false);
      break;
    case "tests": {
      const before = errors.length;
      count("passed");
      count("failed");
      count("skipped", false);
      if (errors.length === before && (o.passed as number) + (o.failed as number) + ((o.skipped as number | undefined) ?? 0) === 0) errors.push("count at least one test");
      text("label", LABEL_MAX, false);
      break;
    }
    case "diff":
      text("file", FILE_MAX);
      count("added");
      count("removed");
      break;
    case "agents":
      if (!Array.isArray(o.agents) || o.agents.length < 1 || o.agents.length > AGENTS_MAX) errors.push(`agents must list 1 to ${AGENTS_MAX} agents`);
      else
        o.agents.forEach((entry, i) => {
          const agent = (typeof entry === "object" && entry !== null ? entry : {}) as { role?: unknown; state?: unknown };
          if (!AGENT_ROLES.includes(agent.role as string)) errors.push(`agents[${i}].role must be one of ${AGENT_ROLES.join(", ")}`);
          if (!AGENT_STATES.includes(agent.state as AgentState)) errors.push(`agents[${i}].state must be ${AGENT_STATES.slice(0, -1).join(", ")} or ${AGENT_STATES.at(-1)}`);
        });
      text("label", LABEL_MAX, false);
      break;
    default:
      errors.push(`kind must be ${KINDS.slice(0, -1).join(", ")} or ${KINDS.at(-1)}`);
  }
  return errors.length ? { errors } : { spec: input as ChatAnimationSpec };
}
