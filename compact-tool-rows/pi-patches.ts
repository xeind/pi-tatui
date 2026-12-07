// pi-tatui's patch layer: every change it makes to pi's private internals goes through here, apart
// from its core, which uses pi's public extension API only. Pi has no hook for how a user message,
// a queued message, a reply's hidden thinking or a code block is drawn, nor for fullscreen mouse
// input or what a copy puts on the clipboard, so those features wrap a method on pi's prototypes.
//
// A pi update can change those internals in ways no check catches, so the whole layer can be turned
// off while the core keeps working: PI_TATUI_SAFE=1, or "patches": false in compact-tool-rows.json.
import { existsSync, readFileSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

/** The features that patch pi, one name each. */
export type PatchFeature = "prompt bar" | "queued messages" | "compaction line" | "thinking line" | "fullscreen hover" | "code panel" | "code copy";

/** Whether the patch layer may change pi: off with PI_TATUI_SAFE=1 or "patches": false. Read at each call. */
export function patchesAllowed(): boolean {
  if (process.env.PI_TATUI_SAFE === "1") return false;
  const path = `${getAgentDir()}/compact-tool-rows.json`;
  if (!existsSync(path)) return true;
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { patches?: unknown } | null)?.patches !== false;
  } catch {
    // The settings file's own readers report what is wrong with it; the patches stay on.
    return true;
  }
}

/** A method that a patch replaced: the original pi's, the wrapper, and the way to put pi's back. */
export type Patched<T> = { original: T; wrapper: T; restore(): void };

/**
 * Replace `target[method]` with `wrap(original)`. Pi's own method is kept on the target under `key`, so
 * a reloaded extension wraps pi's method again rather than an earlier wrapper. `restore()` puts pi's
 * back unless a newer instance has wrapped it since. Undefined, with nothing changed, when the layer
 * is off or the target has no such method.
 */
export function patchMethod<T extends (...args: never[]) => unknown>(
  _feature: PatchFeature,
  target: object | undefined,
  method: string,
  key: symbol,
  wrap: (original: T) => T,
): Patched<T> | undefined {
  if (!target || !patchesAllowed()) return undefined;
  const slots = target as Record<PropertyKey, unknown>;
  const original = (slots[key] ?? slots[method]) as T | undefined;
  if (typeof original !== "function") return undefined;
  slots[key] = original;
  const wrapper = wrap(original);
  slots[method] = wrapper;
  return {
    original,
    wrapper,
    restore() {
      if (slots[method] !== wrapper) return;
      slots[method] = original;
      delete slots[key];
    },
  };
}
