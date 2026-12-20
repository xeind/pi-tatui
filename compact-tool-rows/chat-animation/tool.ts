// show_animation: the tool the model calls to draw a chat animation. It checks the spec (one sentence
// per refused field), allows 2 a run, tells the model what it drew, and draws it in its own result
// row, which plays from the moment the result landed and then holds. "chatAnimations": false in
// pi-tatui.json leaves it unregistered.
import { existsSync, readFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { settingsPath } from "../drawing.ts";
import { stopFrames } from "../frame-clock.ts";
import { describeAnimation, playMs } from "./draw.ts";
import { type Playback, animationView, clearOfScrollbar } from "./entry.ts";
import { AGENT_ROLES, AGENT_STATES, type ChatAnimationSpec, COLOR_TOKENS, GIT_OPS, GIT_RESULTS, KINDS, STEP_STATUSES, WAVE_NAMES, validateSpec } from "./spec.ts";

export const CHAT_ANIMATION_TOOL = "show_animation";
/** Animations the model may show in one agent run. */
const PER_RUN = 2;

const DESCRIPTION = [
  "Draw a short animation in the chat: a progress bar or pips (progress), stages a pulse travels along (flow),",
  "a labelled wave (wave), a short checklist whose marks land one by one (steps), a git push, pull, commit,",
  "merge, branch or rebase landing (git), a share of a limit (meter), how a number moved (sparkline),",
  "a test run's result (tests), how large a change to one file is (diff), a team of subagents and where each stands (agents),",
  "2 to 4 key figures side by side (kpi), a bar split into parts with high and crit markers (segments),",
  "a small bordered card of label and value rows with a title and footer (card),",
  "or a dashboard of key figures, a bar, a ranked table and a chart with events (dashboard), for a summary the user asked for.",
  "Set celebrate only when the user asks to celebrate or a goal they set is met; it throws confetti over a kpi, segments, card or dashboard.",
  "Use it only when motion makes a flow of steps or a state clearer than text, such as the stages a change went through or how far a job got.",
  "Do not use it to decorate a reply.",
  `At most ${PER_RUN} a turn.`,
  "It plays for up to 3 seconds, then stays in the transcript as a still frame; the result tells you what was shown.",
].join(" ");

const PARAMETERS = Type.Object({
  kind: StringEnum(KINDS, { description: `What to draw: ${KINDS.slice(0, -1).join(", ")} or ${KINDS.at(-1)}` }),
  label: Type.Optional(Type.String({ description: "What it is about, up to 40 characters; progress, wave, meter, sparkline and segments need one" })),
  value: Type.Optional(Type.Number({ description: "progress: how far, from 0 to 1 (or give done and total); meter: the amount, 0 to max" })),
  done: Type.Optional(Type.Integer({ description: "progress: pips done, with total" })),
  total: Type.Optional(Type.Integer({ description: "progress: pips in all, 1 to 20" })),
  nodes: Type.Optional(Type.Array(Type.String(), { description: "flow: 2 to 5 stage names, up to 12 characters each" })),
  shape: Type.Optional(StringEnum(WAVE_NAMES, { description: "wave: which wave" })),
  cells: Type.Optional(Type.Integer({ description: "wave: how wide, 4 to 16 cells; 8 by default" })),
  durationMs: Type.Optional(Type.Integer({ description: "wave: how long it plays, 500 to 3000 ms; 2000 by default" })),
  steps: Type.Optional(
    Type.Array(Type.Object({ title: Type.String(), status: StringEnum(STEP_STATUSES) }), { description: "steps: 2 to 6 steps, each a title up to 40 characters and a status" }),
  ),
  op: Type.Optional(StringEnum(GIT_OPS, { description: "git: what was done" })),
  branch: Type.Optional(Type.String({ description: "git: the branch, up to 40 characters; not needed for commit" })),
  result: Type.Optional(StringEnum(GIT_RESULTS, { description: "git: how it ended; ok by default" })),
  range: Type.Optional(Type.String({ description: "git: the commits it moved, such as 1413b23..f79512c" })),
  max: Type.Optional(Type.Number({ description: "meter: the limit, above 0; segments: what the whole bar stands for, the parts' sum by default" })),
  unit: Type.Optional(Type.String({ description: "meter, sparkline, segments: the unit, up to 8 characters" })),
  warnAt: Type.Optional(Type.Number({ description: "meter: the share past which it turns to the warning colour; 0.6 by default" })),
  values: Type.Optional(Type.Array(Type.Number(), { description: "sparkline: 2 to 40 numbers, none below 0, oldest first" })),
  passed: Type.Optional(Type.Integer({ description: "tests: how many passed, 0 or more" })),
  failed: Type.Optional(Type.Integer({ description: "tests: how many failed, 0 or more" })),
  skipped: Type.Optional(Type.Integer({ description: "tests: how many were skipped; 0 by default" })),
  file: Type.Optional(Type.String({ description: "diff: the file's path, up to 60 characters" })),
  added: Type.Optional(Type.Integer({ description: "diff: lines added, 0 or more" })),
  removed: Type.Optional(Type.Integer({ description: "diff: lines removed, 0 or more" })),
  agents: Type.Optional(
    Type.Array(Type.Object({ role: StringEnum(AGENT_ROLES), state: StringEnum(AGENT_STATES) }), { description: "agents: 1 to 8 subagents, each a role and a state" }),
  ),
  columns: Type.Optional(
    Type.Array(Type.Object({ label: Type.String(), value: Type.Union([Type.Number(), Type.String()]), sub: Type.Optional(Type.String()) }), {
      description: "kpi: 2 to 4 figures, each a label (up to 24 characters), a value (a number, which counts up, or up to 12 characters) and an optional sub line",
    }),
  ),
  parts: Type.Optional(
    Type.Array(Type.Object({ label: Type.String(), value: Type.Number(), token: Type.Optional(StringEnum(COLOR_TOKENS)) }), {
      description: "segments: 1 to 6 parts, each a label up to 16 characters, a value of 0 or more and an optional colour",
    }),
  ),
  high: Type.Optional(Type.Number({ description: "segments: where the warning marker stands, 0 to max" })),
  crit: Type.Optional(Type.Number({ description: "segments: where the critical marker stands, 0 to max, above high" })),
  title: Type.Optional(Type.String({ description: "card: the title in its top rule, up to 40 characters; dashboard: its header, up to 24" })),
  subtitle: Type.Optional(Type.String({ description: "dashboard: a dim note after the title, up to 40 characters" })),
  status: Type.Optional(
    Type.Object({ label: Type.String(), token: Type.Optional(StringEnum(COLOR_TOKENS)) }, { description: "dashboard: a badge on the right, a label up to 10 characters and a colour" }),
  ),
  kpis: Type.Optional(
    Type.Array(Type.Object({ label: Type.String(), value: Type.Union([Type.Number(), Type.String()]), sub: Type.Optional(Type.String()) }), {
      description: "dashboard: 2 to 4 key figures, as kpi columns; required",
    }),
  ),
  bar: Type.Optional(
    Type.Object(
      {
        label: Type.String(),
        parts: Type.Array(Type.Object({ label: Type.String(), value: Type.Number(), token: Type.Optional(StringEnum(COLOR_TOKENS)) })),
        max: Type.Optional(Type.Number()),
        high: Type.Optional(Type.Number()),
        crit: Type.Optional(Type.Number()),
        unit: Type.Optional(Type.String()),
      },
      { description: "dashboard: a full-width bar, as a segments spec (label, 1 to 6 parts, max, high, crit, unit)" },
    ),
  ),
  table: Type.Optional(
    Type.Object(
      {
        title: Type.String(),
        rows: Type.Array(Type.Object({ label: Type.String(), value: Type.Number(), trend: Type.Optional(Type.Array(Type.Number())), token: Type.Optional(StringEnum(COLOR_TOKENS)) })),
        column: Type.Optional(Type.String()),
        unit: Type.Optional(Type.String()),
        highlight: Type.Optional(Type.Integer()),
        inspect: Type.Optional(Type.String()),
      },
      {
        description:
          "dashboard: a ranked table, a title up to 30 characters and 1 to 5 rows (label up to 16, value of 0 or more, optional trend of 2 to 20 numbers); column names the value column (up to 8), highlight is a row number, inspect a note up to 60",
      },
    ),
  ),
  chart: Type.Optional(
    Type.Object(
      {
        title: Type.String(),
        values: Type.Array(Type.Number()),
        threshold: Type.Optional(Type.Number()),
        unit: Type.Optional(Type.String()),
        from: Type.Optional(Type.String()),
        to: Type.Optional(Type.String()),
      },
      { description: "dashboard: an area chart, a title up to 30 characters and 2 to 40 values of 0 or more, oldest first; a dashed threshold; from and to label its ends (up to 8)" },
    ),
  ),
  events: Type.Optional(
    Type.Array(Type.Object({ time: Type.String(), text: Type.String(), token: Type.Optional(StringEnum(COLOR_TOKENS)) }), {
      description: "dashboard: up to 3 events under the chart, each a time up to 8 characters and a text up to 40",
    }),
  ),
  rows: Type.Optional(Type.Array(Type.Object({ label: Type.String(), value: Type.String() }), { description: "card: 1 to 8 rows, each a label up to 16 characters and a value up to 40" })),
  footer: Type.Optional(Type.String({ description: "card: a note in its bottom rule, up to 40 characters" })),
  celebrate: Type.Optional(Type.Boolean({ description: "kpi, segments, card, dashboard: confetti as it lands; only when the user asks to celebrate or a goal they set is met" })),
  color: Type.Optional(StringEnum(COLOR_TOKENS, { description: "A theme colour for what moves; accent by default" })),
});

type Details = { spec?: ChatAnimationSpec; landedAt?: number };

/** Whether the user left the tool on: "chatAnimations": false in the settings file turns it off. */
function toolEnabled(): boolean {
  const path = settingsPath();
  if (!existsSync(path)) return true;
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { chatAnimations?: unknown } | null)?.chatAnimations !== false;
  } catch {
    return true;
  }
}

export function registerChatAnimationTool(pi: ExtensionAPI): void {
  if (!toolEnabled()) return;
  let shownThisRun = 0;
  const playing = new Set<object>();
  const refuse = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} as Details, isError: true });

  pi.registerTool({
    name: CHAT_ANIMATION_TOOL,
    label: "Animation",
    description: DESCRIPTION,
    parameters: PARAMETERS,
    renderShell: "self",
    async execute(_toolCallId, params) {
      if (shownThisRun >= PER_RUN) return refuse(`show_animation: at most ${PER_RUN} animations a turn; this one was not shown.`);
      const checked = validateSpec(params);
      if ("errors" in checked) return refuse(`show_animation: ${checked.errors.join("; ")}.`);
      shownThisRun++;
      const seconds = (playMs(checked.spec) / 1000).toFixed(1);
      return {
        content: [{ type: "text" as const, text: `Shown: ${describeAnimation(checked.spec)}, ${seconds} s, then still.` }],
        details: { spec: checked.spec, landedAt: Date.now() } as Details,
      };
    },
    // The call draws no row of its own: the result row is the animation.
    renderCall: () => ({ render: () => [], invalidate: () => {} }),
    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details as Details | undefined;
      if (isPartial) return { render: () => [], invalidate: () => {} };
      if (!details?.spec || details.landedAt === undefined) {
        const reason = result.content.map((part) => ("text" in part ? part.text : "")).join("").replace(/^show_animation: /, "");
        return clearOfScrollbar({ render: (width: number) => [truncateToWidth(theme.fg("dim", ` animation not shown: ${reason}`), width, "…")], invalidate: () => {} });
      }
      // context.state lives as long as the row, across the views pi rebuilds: a click or /replay stays.
      return clearOfScrollbar(animationView(details.spec, details.landedAt, theme, () => context.invalidate(), playing, expanded, context.state as Playback));
    },
  });

  pi.on("agent_start", () => {
    shownThisRun = 0;
  });
  pi.on("session_shutdown", () => {
    for (const owner of playing) stopFrames(owner);
    playing.clear();
  });
}
