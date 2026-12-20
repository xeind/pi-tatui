// `"motion"` in pi-tatui.json: how much the screen may move. Pure: no pi imports, so node:test can load it.
import { MOTIONS, type Motion } from "../tui-bridge/frame-clock.ts";

export const DEFAULT_MOTION: Motion = "full";

/** The motion the settings text asks for, and what is wrong with it; a bad value keeps full. */
export function parseMotionSettings(source: string): { motion: Motion; problems: string[] } {
  let value: unknown;
  try {
    value = (JSON.parse(source) as { motion?: unknown } | null)?.motion;
  } catch {
    return { motion: DEFAULT_MOTION, problems: [] };
  }
  if (value === undefined) return { motion: DEFAULT_MOTION, problems: [] };
  if (!MOTIONS.includes(value as Motion)) return { motion: DEFAULT_MOTION, problems: [`"motion" must be one of ${MOTIONS.map((m) => JSON.stringify(m)).join(", ")}`] };
  return { motion: value as Motion, problems: [] };
}
