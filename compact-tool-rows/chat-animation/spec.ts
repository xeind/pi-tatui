// What a chat animation is: a small JSON spec, checked field by field. A refused spec gets one short
// sentence per field, which a model can read and act on. Pure.

/** The theme tokens an animation may be coloured with: nothing else carries colour. */
export const COLOR_TOKENS = ["accent", "mdLink", "success", "warning", "error", "muted", "dim", "text"] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
/** No animation plays longer than this; then it holds its final frame. */
export const PLAY_MAX_MS = 3_000;

/** A bar filling to `value`, or pips lighting to `steps.done`. */
export type ProgressSpec = { kind: "progress"; label: string; value?: number; steps?: { done: number; total: number }; color?: ColorToken };
export type ChatAnimationSpec = ProgressSpec;

const LABEL_MAX = 40;
const STEPS_MAX = 20;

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
  if (o.color !== undefined && !COLOR_TOKENS.includes(o.color as ColorToken)) errors.push(`color must be one of ${COLOR_TOKENS.join(", ")}`);
  switch (o.kind) {
    case "progress": {
      text("label", LABEL_MAX);
      if (o.value === undefined && o.steps === undefined) errors.push("give value (0 to 1) or steps ({done, total})");
      if (o.value !== undefined && !(typeof o.value === "number" && o.value >= 0 && o.value <= 1)) errors.push("value must be a number from 0 to 1");
      if (o.steps !== undefined) {
        const { done, total } = (o.steps ?? {}) as { done?: unknown; total?: unknown };
        if (!Number.isInteger(total) || (total as number) < 1 || (total as number) > STEPS_MAX) errors.push(`steps.total must be a whole number from 1 to ${STEPS_MAX}`);
        else if (!Number.isInteger(done) || (done as number) < 0 || (done as number) > (total as number)) errors.push("steps.done must be a whole number from 0 to steps.total");
      }
      break;
    }
    default:
      errors.push("kind must be progress");
  }
  return errors.length ? { errors } : { spec: input as ChatAnimationSpec };
}
