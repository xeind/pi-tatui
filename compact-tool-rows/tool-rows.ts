// Compact rows that other extensions draw for their own tools, through pi-tatui/draw. pi loads
// pi-tatui and the extension that imports pi-tatui/draw as separate module instances, so the
// drawers live on globalThis under one symbol, as the frame clock does.
import type { Theme } from "@earendil-works/pi-coding-agent";

/** One call as pi-tatui knows it, handed to a row drawer. */
export type ToolRowCall = {
  toolName: string;
  args: Readonly<Record<string, unknown>>;
  status: "running" | "done" | "failed";
  /** While the call runs, the time since it started; then how long it took. Undefined when not known. */
  durationMs: number | undefined;
  /** The call's result once it has one, as pi gives it to a tool renderer. */
  result: { content?: unknown; details?: unknown } | undefined;
};

/**
 * Draws a call's compact row as one line at most `width` columns wide. pi-tatui has already kept
 * pi's scrollbar cell out of `width`, and cuts a longer line. Undefined draws pi-tatui's own row.
 * It is called on each frame while the call runs and once when it changes after that.
 */
export type ToolRowDrawer = (call: ToolRowCall, width: number, theme: Theme) => string | undefined;

const DRAWERS = Symbol.for("pi-tatui.tool-rows");
const drawers = ((globalThis as Record<symbol, Map<string, ToolRowDrawer> | undefined>)[DRAWERS] ??= new Map());

/**
 * Draw `toolName`'s compact row with `draw` from now on. It applies to the tools pi-tatui draws as
 * compact rows (bash, read, edit, write, grep, find, ls, the lsp_ tools and web_explore), and to a row
 * that shows that one call alone. A drawer that throws is skipped and pi-tatui's own row is drawn.
 * Returns a function that removes the drawer, if it is still the one registered.
 */
export function registerToolRow(toolName: string, draw: ToolRowDrawer): () => void {
  drawers.set(toolName, draw);
  return () => {
    if (drawers.get(toolName) === draw) drawers.delete(toolName);
  };
}

/** The drawer registered for `toolName`, if any. */
export const toolRowDrawer = (toolName: string): ToolRowDrawer | undefined => drawers.get(toolName);
