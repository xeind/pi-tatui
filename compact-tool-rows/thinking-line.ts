// Hides pi's hidden-thinking placeholder ("Thinking...") both while streaming and when finished so
// collapsed thinking takes zero transcript rows and never bounces scroll height. Pressing Ctrl+T
// unhides full thinking blocks directly (pi stops emitting the placeholder label, so this wrapper
// passes them through untouched).
//
// Pi has no hook for how an assistant message is drawn, so this wraps AssistantMessageComponent.render.
import { AssistantMessageComponent } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripClosedThoughtLines } from "./thought-format.ts";

const ORIGINAL = Symbol.for("thinking-line:original-render");
/** Colour codes and shell-integration marks: they take no cell on screen. */
const STYLE_CODES = /\x1b\][^\x07]*\x07|\x1b\[[0-9;:]*m/g;

type Message = {
  hiddenThinkingLabel?: string;
};
type Render = (this: Message, width: number) => string[];

export function registerThinkingLine(pi: ExtensionAPI): void {
  const prototype = AssistantMessageComponent?.prototype as unknown as Record<PropertyKey, unknown> | undefined;
  if (typeof prototype?.render !== "function") return;
  const original = (prototype[ORIGINAL] ?? prototype.render) as Render;
  prototype[ORIGINAL] = original;

  /** Cached output keyed by the lines array pi returns, so repeated frames are O(1). */
  const drawnCache = new WeakMap<readonly string[], { label: string; lines: string[] }>();

  const wrapper: Render = function (width) {
    const lines = original.call(this, width);
    const label = this.hiddenThinkingLabel?.trim();
    if (!label) return lines;

    const cached = drawnCache.get(lines);
    if (cached && cached.label === label) return cached.lines;

    const hiddenIndices = new Set<number>();
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].replace(STYLE_CODES, "").trim() === label) hiddenIndices.add(i);
    }
    const result = hiddenIndices.size === 0 ? lines : stripClosedThoughtLines(lines, hiddenIndices);
    drawnCache.set(lines, { label, lines: result });
    return result;
  };
  prototype.render = wrapper;

  pi.on("session_shutdown", () => {
    if (prototype.render !== wrapper) return;
    prototype.render = original;
    delete prototype[ORIGINAL];
  });
}
