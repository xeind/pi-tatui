// What a chat animation is: a small JSON spec, checked field by field. A refused spec gets one short
// sentence per field, which a model can read and act on. Pure.
import { ROLE_WAVES } from "../breathing-waves.ts";
import { cleanValue, singleLine } from "../control-codes.ts";
import { WAVE_SHAPES } from "../wave-format.ts";

/** The theme tokens an animation may be coloured with: nothing else carries colour. */
export const COLOR_TOKENS = ["accent", "mdLink", "success", "warning", "error", "muted", "dim", "text"] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
/** No animation plays longer than this; then it holds its final frame. */
export const PLAY_MAX_MS = 3_000;
export const KINDS = ["progress", "flow", "wave", "steps", "git", "meter", "sparkline", "tests", "diff", "agents", "kpi", "segments", "card", "dashboard"] as const;
/** The cards: the kinds that may throw confetti as they land (`celebrate: true`). */
export const CARD_KINDS = ["kpi", "segments", "card", "dashboard"] as const;
/** The kinds that draw their `color`; every kind accepts one. */
export const COLOR_KINDS: readonly string[] = ["progress", "flow", "wave", "steps", "sparkline", "agents", "kpi", "card"] satisfies (typeof KINDS)[number][];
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
/** 2 to 4 key figures side by side: a number counts up, a text types in. */
export type KpiSpec = { kind: "kpi"; columns: { label: string; value: number | string; sub?: string }[]; celebrate?: boolean; color?: ColorToken };
/** A bar split into parts, each growing in turn, with optional high and crit markers. */
export type SegmentsSpec = {
  kind: "segments";
  label: string;
  parts: { label: string; value: number; token?: ColorToken }[];
  max?: number;
  high?: number;
  crit?: number;
  unit?: string;
  celebrate?: boolean;
  color?: ColorToken;
};
/** A thin-bordered card: its title in the top rule, label and value rows, an optional footer in the bottom rule. */
export type CardSpec = { kind: "card"; title: string; rows: { label: string; value: string }[]; footer?: string; celebrate?: boolean; color?: ColorToken };
/**
 * A dashboard: a header with a status badge, key figures, a full-width bar, and a ranked table and an
 * area chart with events, side by side or stacked; without a chart the events have a panel. Only the
 * title and the figures are required.
 */
export type DashboardSpec = {
  kind: "dashboard";
  title: string;
  subtitle?: string;
  status?: { label: string; token?: ColorToken };
  kpis: KpiSpec["columns"];
  bar?: Omit<SegmentsSpec, "kind" | "celebrate" | "color">;
  table?: { title: string; rows: { label: string; value: number; trend?: number[]; token?: ColorToken }[]; column?: string; unit?: string; highlight?: number; inspect?: string };
  chart?: { title: string; values: number[]; threshold?: number; unit?: string; from?: string; to?: string };
  events?: { time: string; text: string; token?: ColorToken }[];
  /** A 4x2 loader beside the header, moving while this session's subagents work (/tatui-session). */
  badge?: "subagents";
  celebrate?: boolean;
  color?: ColorToken;
};
export type ChatAnimationSpec =
  | DashboardSpec
  | ProgressSpec
  | FlowSpec
  | WaveSpec
  | StepsSpec
  | GitSpec
  | MeterSpec
  | SparklineSpec
  | TestsSpec
  | DiffSpec
  | AgentsSpec
  | KpiSpec
  | SegmentsSpec
  | CardSpec;

const LABEL_MAX = 40;
const PIPS_MAX = 20;
const NODE_MAX = 12;
const UNIT_MAX = 8;
const FILE_MAX = 60;
const AGENTS_MAX = 8;
const KPI_LABEL_MAX = 24;
const KPI_VALUE_MAX = 12;
const PART_LABEL_MAX = 16;
const CARD_ROWS_MAX = 8;
const DASHBOARD_TITLE_MAX = 24;
const PANEL_TITLE_MAX = 30;
const STATUS_MAX = 10;
const TABLE_ROWS_MAX = 5;
const INSPECT_MAX = 60;
const EVENTS_MAX = 3;

/** `input` as a spec, its text cleaned for drawing on one row, or the reasons it is refused. */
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
  if (o.celebrate !== undefined) {
    if (typeof o.celebrate !== "boolean") errors.push("celebrate must be true or false");
    else if (KINDS.includes(o.kind as never) && !CARD_KINDS.includes(o.kind as never)) errors.push(`celebrate is for ${CARD_KINDS.slice(0, -1).join(", ")} and ${CARD_KINDS.at(-1)}`);
  }
  const short = (value: unknown, max: number) => typeof value === "string" && value.trim() !== "" && [...value].length <= max;
  const entries = (key: string, min: number, max: number, noun: string) => {
    const list = o[key];
    if (Array.isArray(list) && list.length >= min && list.length <= max) return list.map((entry) => (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>);
    errors.push(`${key} must list ${min} to ${max} ${noun}`);
    return [];
  };
  const amount = (key: string, max: number | undefined) => {
    const value = o[key];
    if (value !== undefined && !(typeof value === "number" && value >= 0 && (max === undefined || value <= max))) errors.push(`${key} must be a number from 0 to max`);
  };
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
    case "kpi":
      entries("columns", 2, 4, "columns").forEach((column, i) => {
        if (!short(column.label, KPI_LABEL_MAX)) errors.push(`columns[${i}].label must be 1 to ${KPI_LABEL_MAX} characters`);
        if (!((typeof column.value === "number" && Number.isFinite(column.value) && column.value >= 0) || short(column.value, KPI_VALUE_MAX)))
          errors.push(`columns[${i}].value must be a number, 0 or more, or 1 to ${KPI_VALUE_MAX} characters`);
        if (column.sub !== undefined && !short(column.sub, KPI_LABEL_MAX)) errors.push(`columns[${i}].sub must be 1 to ${KPI_LABEL_MAX} characters`);
      });
      break;
    case "segments": {
      text("label", LABEL_MAX);
      const parts = entries("parts", 1, 6, "parts");
      parts.forEach((part, i) => {
        if (!short(part.label, PART_LABEL_MAX)) errors.push(`parts[${i}].label must be 1 to ${PART_LABEL_MAX} characters`);
        if (!(typeof part.value === "number" && Number.isFinite(part.value) && part.value >= 0)) errors.push(`parts[${i}].value must be a number, 0 or more`);
        if (part.token !== undefined && !COLOR_TOKENS.includes(part.token as ColorToken)) errors.push(`parts[${i}].token must be one of ${COLOR_TOKENS.join(", ")}`);
      });
      const sum = parts.reduce((total, part) => total + (typeof part.value === "number" && part.value > 0 ? part.value : 0), 0);
      if (o.max !== undefined && !(typeof o.max === "number" && o.max > 0)) errors.push("max must be a number above 0");
      else if (typeof o.max === "number" && sum > o.max) errors.push(`parts add up to ${sum}, above max ${o.max}`);
      const scale = typeof o.max === "number" ? o.max : undefined;
      amount("high", scale);
      amount("crit", scale);
      if (typeof o.high === "number" && typeof o.crit === "number" && o.high >= o.crit) errors.push("high must be below crit");
      text("unit", UNIT_MAX, false);
      break;
    }
    case "card":
      text("title", LABEL_MAX);
      entries("rows", 1, CARD_ROWS_MAX, "rows").forEach((row, i) => {
        if (!short(row.label, PART_LABEL_MAX)) errors.push(`rows[${i}].label must be 1 to ${PART_LABEL_MAX} characters`);
        if (!short(row.value, LABEL_MAX)) errors.push(`rows[${i}].value must be 1 to ${LABEL_MAX} characters`);
      });
      text("footer", LABEL_MAX, false);
      break;
    case "dashboard": {
      text("title", DASHBOARD_TITLE_MAX);
      text("subtitle", LABEL_MAX, false);
      const token = (value: unknown, path: string) => value !== undefined && !COLOR_TOKENS.includes(value as ColorToken) && errors.push(`${path} must be one of ${COLOR_TOKENS.join(", ")}`);
      const within = (value: unknown, max: number, path: string) => !short(value, max) && errors.push(`${path} must be 1 to ${max} characters`);
      const part = (key: string) => (typeof o[key] === "object" && o[key] !== null ? (o[key] as Record<string, unknown>) : undefined);
      const status = part("status");
      if (o.status !== undefined) {
        within(status?.label, STATUS_MAX, "status.label");
        token(status?.token, "status.token");
      }
      // The figures and the bar are a kpi and a segments: their checks, with the fields renamed.
      const figures = validateSpec({ kind: "kpi", columns: o.kpis });
      if ("errors" in figures) errors.push(...figures.errors.map((error) => error.replace(/^columns/, "kpis")));
      if (o.bar !== undefined) {
        const bar = validateSpec({ ...part("bar"), kind: "segments" });
        if ("errors" in bar) errors.push(...bar.errors.map((error) => `bar.${error}`));
      }
      const table = part("table");
      if (o.table !== undefined) {
        within(table?.title, PANEL_TITLE_MAX, "table.title");
        if (table?.column !== undefined) within(table.column, UNIT_MAX, "table.column");
        if (table?.unit !== undefined) within(table.unit, UNIT_MAX, "table.unit");
        if (table?.inspect !== undefined) within(table.inspect, INSPECT_MAX, "table.inspect");
        const rows = Array.isArray(table?.rows) && table.rows.length >= 1 && table.rows.length <= TABLE_ROWS_MAX ? (table.rows as unknown[]) : undefined;
        if (!rows) errors.push(`table.rows must list 1 to ${TABLE_ROWS_MAX} rows`);
        rows?.forEach((entry, i) => {
          const row = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
          within(row.label, PART_LABEL_MAX, `table.rows[${i}].label`);
          if (!(typeof row.value === "number" && Number.isFinite(row.value) && row.value >= 0)) errors.push(`table.rows[${i}].value must be a number, 0 or more`);
          if (row.trend !== undefined && !(Array.isArray(row.trend) && row.trend.length >= 2 && row.trend.length <= 20 && row.trend.every((v) => typeof v === "number" && Number.isFinite(v))))
            errors.push(`table.rows[${i}].trend must list 2 to 20 numbers`);
          token(row.token, `table.rows[${i}].token`);
        });
        const last = (rows?.length ?? 1) - 1;
        if (table?.highlight !== undefined && !(Number.isInteger(table.highlight) && (table.highlight as number) >= 0 && (table.highlight as number) <= last))
          errors.push(`table.highlight must be a row number from 0 to ${last}`);
      }
      const chart = part("chart");
      if (o.chart !== undefined) {
        within(chart?.title, PANEL_TITLE_MAX, "chart.title");
        const values = chart?.values;
        if (!(Array.isArray(values) && values.length >= 2 && values.length <= 40 && values.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)))
          errors.push("chart.values must list 2 to 40 numbers, none below 0");
        if (chart?.threshold !== undefined && !(typeof chart.threshold === "number" && chart.threshold >= 0)) errors.push("chart.threshold must be a number, 0 or more");
        for (const key of ["unit", "from", "to"]) if (chart?.[key] !== undefined) within(chart[key], UNIT_MAX, `chart.${key}`);
      }
      if (o.events !== undefined) {
        if (!(Array.isArray(o.events) && o.events.length <= EVENTS_MAX)) errors.push(`events must list 0 to ${EVENTS_MAX} events`);
        else
          o.events.forEach((entry, i) => {
            const event = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
            within(event.time, UNIT_MAX, `events[${i}].time`);
            within(event.text, LABEL_MAX, `events[${i}].text`);
            token(event.token, `events[${i}].token`);
          });
      }
      if (o.badge !== undefined && o.badge !== "subagents") errors.push('badge must be "subagents"');
      break;
    }
    default:
      errors.push(`kind must be ${KINDS.slice(0, -1).join(", ")} or ${KINDS.at(-1)}`);
  }
  return errors.length ? { errors } : { spec: cleanValue(input as ChatAnimationSpec, singleLine) };
}
