// `"motion"` and `"holdWhenHidden"` in pi-tatui.json: how much the screen may move, and whether it
// slows and holds while nobody sees it. Pure: no pi imports, so node:test can load it.
import { MOTIONS, type Motion } from "../tui-bridge/frame-clock.ts";

export const DEFAULT_MOTION: Motion = "full";
export const DEFAULT_HOLD_WHEN_HIDDEN = true;

/** The motion and hold the settings text asks for, and what is wrong with them; a bad value keeps the default. */
export function parseMotionSettings(source: string): { motion: Motion; holdWhenHidden: boolean; problems: string[] } {
  let object: { motion?: unknown; holdWhenHidden?: unknown } | null;
  try {
    object = JSON.parse(source) as typeof object;
  } catch {
    return { motion: DEFAULT_MOTION, holdWhenHidden: DEFAULT_HOLD_WHEN_HIDDEN, problems: [] };
  }
  const problems: string[] = [];
  let motion = DEFAULT_MOTION;
  const value = object?.motion;
  if (MOTIONS.includes(value as Motion)) motion = value as Motion;
  else if (value !== undefined) problems.push(`"motion" must be one of ${MOTIONS.map((m) => JSON.stringify(m)).join(", ")}`);
  let holdWhenHidden = DEFAULT_HOLD_WHEN_HIDDEN;
  const hold = object?.holdWhenHidden;
  if (typeof hold === "boolean") holdWhenHidden = hold;
  else if (hold !== undefined) problems.push('"holdWhenHidden" must be true or false');
  return { motion, holdWhenHidden, problems };
}
