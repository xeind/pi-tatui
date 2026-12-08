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
import { playMs } from "./draw.ts";
import { animationView } from "./entry.ts";
import { type ChatAnimationSpec, COLOR_TOKENS, validateSpec } from "./spec.ts";

export const CHAT_ANIMATION_TOOL = "show_animation";
/** Animations the model may show in one agent run. */
const PER_RUN = 2;

const DESCRIPTION = [
  "Draw a short animation in the chat: a progress bar or pips (progress).",
  "Use it only when motion makes a flow of steps or a state clearer than text, such as how far a job got.",
  "Do not use it to decorate a reply.",
  `At most ${PER_RUN} a turn.`,
  "It plays for up to 3 seconds, then stays in the transcript as a still frame; the result tells you what was shown.",
].join(" ");

const PARAMETERS = Type.Object({
  kind: StringEnum(["progress"], { description: "What to draw: progress, a bar filling to value or pips lighting to steps.done" }),
  label: Type.Optional(Type.String({ description: "What it is about, up to 40 characters" })),
  value: Type.Optional(Type.Number({ description: "progress: how far, from 0 to 1 (or give steps)" })),
  steps: Type.Optional(Type.Object({ done: Type.Integer(), total: Type.Integer() }, { description: "progress: steps done of total, total up to 20 (or give value)" })),
  color: Type.Optional(StringEnum(COLOR_TOKENS, { description: "A theme colour for what moves; accent by default" })),
});

type Details = { spec?: ChatAnimationSpec; landedAt?: number };

/** What was drawn, in words, for the model. */
export function describeAnimation(spec: ChatAnimationSpec): string {
  const amount = spec.steps ? `${spec.steps.done} of ${spec.steps.total} steps` : `${Math.round((spec.value ?? 0) * 100)}%`;
  return `${spec.kind} "${spec.label}" at ${amount}${spec.color ? ` (${spec.color})` : ""}`;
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
