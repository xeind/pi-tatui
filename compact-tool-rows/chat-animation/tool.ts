// show_animation: the tool the model calls to draw a chat animation. It checks the spec (one sentence
// per refused field), allows 2 a run, tells the model what it drew, and draws it in its own result
// row, which plays from the moment the result landed and then holds. "chatAnimations": false in
// compact-tool-rows.json leaves it unregistered.
import { existsSync, readFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { stopFrames } from "../frame-clock.ts";
import { playMs, shortAmount } from "./draw.ts";
import { animationView } from "./entry.ts";
import { AGENT_ROLES, AGENT_STATES, type ChatAnimationSpec, COLOR_TOKENS, GIT_OPS, GIT_RESULTS, KINDS, STEP_STATUSES, WAVE_NAMES, validateSpec } from "./spec.ts";

export const CHAT_ANIMATION_TOOL = "show_animation";
/** Animations the model may show in one agent run. */
const PER_RUN = 2;

const DESCRIPTION = [
  "Draw a short animation in the chat: a progress bar or pips (progress), stages a pulse travels along (flow),",
  "a labelled wave (wave), a short checklist whose marks land one by one (steps), a git push, pull, commit,",
  "merge, branch or rebase landing (git), a share of a limit (meter), how a number moved (sparkline),",
  "a test run's result (tests), how large a change to one file is (diff), or a team of subagents and where each stands (agents).",
  "Use it only when motion makes a flow of steps or a state clearer than text, such as the stages a change went through or how far a job got.",
  "Do not use it to decorate a reply.",
  `At most ${PER_RUN} a turn.`,
  "It plays for up to 3 seconds, then stays in the transcript as a still frame; the result tells you what was shown.",
].join(" ");

const PARAMETERS = Type.Object({
  kind: StringEnum(KINDS, { description: "What to draw: progress, flow, wave, steps, git, meter, sparkline, tests, diff or agents" }),
  label: Type.Optional(Type.String({ description: "What it is about, up to 40 characters; progress, wave, meter and sparkline need one" })),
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
  max: Type.Optional(Type.Number({ description: "meter: the limit, above 0" })),
  unit: Type.Optional(Type.String({ description: "meter, sparkline: the unit, up to 8 characters" })),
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
  color: Type.Optional(StringEnum(COLOR_TOKENS, { description: "A theme colour for what moves; accent by default" })),
});

type Details = { spec?: ChatAnimationSpec; landedAt?: number };

/** What was drawn, in words, for the model. */
export function describeAnimation(spec: ChatAnimationSpec): string {
  const what = (() => {
    switch (spec.kind) {
      case "progress":
        return `"${spec.label}" at ${spec.total !== undefined ? `${spec.done ?? 0} of ${spec.total}` : `${Math.round((spec.value ?? 0) * 100)}%`}`;
      case "flow":
        return spec.nodes.join(" → ");
      case "wave":
        return `${spec.shape} "${spec.label}"`;
      case "steps":
        return STEP_STATUSES.map((status) => [status, spec.steps.filter((step) => step.status === status).length] as const)
          .filter(([, count]) => count > 0)
          .map(([status, count]) => `${count} ${status}`)
          .join(", ");
      case "git":
        return [`${spec.op}${spec.branch ? ` ${spec.branch}` : ""}`, spec.result ?? "ok", spec.range].filter(Boolean).join(", ");
      case "meter":
        return `"${spec.label}" at ${shortAmount(spec.value)} of ${shortAmount(spec.max)}${spec.unit ? ` ${spec.unit}` : ""} (${Math.round((spec.value / spec.max) * 100)}%)`;
      case "sparkline":
        return `"${spec.label}", ${spec.values.length} values from ${shortAmount(spec.values[0])} to ${shortAmount(spec.values[spec.values.length - 1])}${spec.unit ? ` ${spec.unit}` : ""}`;
      case "tests":
        return [`${spec.label ? `"${spec.label}" ` : ""}${spec.passed} passed`, `${spec.failed} failed`, ...(spec.skipped ? [`${spec.skipped} skipped`] : [])].join(", ");
      case "diff":
        return `${spec.file} +${spec.added} −${spec.removed}`;
      case "agents":
        return `${spec.label ? `"${spec.label}" ` : ""}${spec.agents.map(({ role, state }) => `${role} ${state}`).join(", ")}`;
    }
  })();
  const color = "color" in spec ? spec.color : undefined;
  return `${spec.kind} ${what}${color ? ` (${color})` : ""}`;
}

/** Whether the user left the tool on: "chatAnimations": false in compact-tool-rows.json turns it off. */
function toolEnabled(): boolean {
  const path = `${getAgentDir()}/compact-tool-rows.json`;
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
    renderResult(result, { isPartial }, theme, context) {
      const details = result.details as Details | undefined;
      if (isPartial) return { render: () => [], invalidate: () => {} };
      if (!details?.spec || details.landedAt === undefined) {
        const reason = result.content.map((part) => ("text" in part ? part.text : "")).join("").replace(/^show_animation: /, "");
        return { render: (width: number) => [truncateToWidth(theme.fg("dim", ` animation not shown: ${reason}`), width, "…")], invalidate: () => {} };
      }
      return animationView(details.spec, details.landedAt, theme, () => context.invalidate(), playing);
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
