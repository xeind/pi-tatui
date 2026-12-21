// pi-tatui's patch layer: every change it makes to pi's private internals goes through here, apart
// from its core, which uses pi's public extension API only. Pi has no hook for how a user message,
// a queued message, a user's ! run, bold text in a reply or a code block is drawn, nor for
// fullscreen mouse input or what a copy puts on the clipboard, nor for drawing see-through over the
// whole screen (/confetti), so those features wrap a method on pi's prototypes.
//
// A pi update can change those internals in ways no check catches, so the whole layer can be turned
// off while the core keeps working: PI_TATUI_SAFE=1, or "patches": false in pi-tatui.json.
// Each patch also guards itself. It is not installed when pi lacks the method or a member it reads,
// and a wrapper that throws hands that call and every later one to pi's own method. Either way the
// user gets one notice. A throw inside pi's render would otherwise end pi.
//
// Where pi has gained a public API for part of a feature's job, the feature uses it, and its patch
// does the rest, or all of it on an older pi (usePublicHook); /tatui-status adds "+ public hook" to
// its row. docs/pi-hooks-audit.md names each API.
import { VERSION } from "@earendil-works/pi-coding-agent";
import { pluginOfPatch } from "./plugin-format.ts";
import { pluginEnabled } from "./plugins.ts";
import { settingsText } from "./themes.ts";

/** The features that patch pi, one name each, in the order /tatui-status lists them. */
const FEATURES = ["prompt bar", "queued messages", "user bash rows", "compaction line", "thinking line", "fullscreen hover", "code panel", "code copy", "screen fx", "terminal title"] as const;
export type PatchFeature = (typeof FEATURES)[number];

/** What became of a patch: in place, given back to pi's own method after a problem, or switched off by the user. */
export type PatchState = { state: "held" | "fell back" | "off"; reason?: string };

/** On globalThis: pi loads each pi-tatui extension with its own copy of this module, and all share one registry. */
type Registry = { states: Map<PatchFeature, PatchState>; hooks?: Set<PatchFeature>; waiting: string[]; notify: ((message: string) => void) | undefined };
const REGISTRY = Symbol.for("pi-tatui.patch-registry");
const registry: Registry = ((globalThis as Record<symbol, Registry | undefined>)[REGISTRY] ??= { states: new Map(), waiting: [], notify: undefined });
const states = registry.states;
// A registry made by an older copy of this module has no hooks map.
const hooks = (registry.hooks ??= new Set());

/** Each patch's state in this pi process. */
export function patchStates(): ReadonlyMap<PatchFeature, PatchState> {
  return states;
}

/** Whether pi's version `version` is `min` or newer; both "major.minor.patch". */
export function piAtLeast(version: string, min: string): boolean {
  const parts = (text: string) => text.split(/[.-]/).slice(0, 3).map(Number);
  const [have, want] = [parts(version), parts(min)];
  for (let i = 0; i < 3; i++) if ((have[i] || 0) !== want[i]) return (have[i] || 0) > want[i];
  return true;
}

/**
 * Whether `feature` may use a public pi API for part of its job, which pi has when `available`: the
 * feature's plugin is on. Records it for /tatui-status, or clears it. The patch layer's switch does
 * not apply: a public API is not a patch.
 */
export function usePublicHook(feature: PatchFeature, available: boolean): boolean {
  const plugin = pluginOfPatch(feature);
  const use = available && !(plugin && !pluginEnabled(plugin.name));
  if (use) hooks.add(feature);
  else hooks.delete(feature);
  return use;
}

/** /tatui-status's lines: each patch's state and reason, then `tui`, a line on Vercel's tui library. */
export function patchStatusLines(tui: string): string[] {
  const width = Math.max(...FEATURES.map((feature) => feature.length));
  const line = (feature: PatchFeature) => {
    const { state, reason } = states.get(feature) ?? { state: "not loaded" };
    const patch = `${state}${reason ? ` (${reason})` : ""}`;
    // Short enough for one row at 44 columns: a longer row pushed the heading off a 30-row screen.
    return `  ${feature.padEnd(width)}  ${patch}${hooks.has(feature) ? " + public hook" : ""}`;
  };
  return [`pi-tatui patches of pi ${VERSION}:`, ...FEATURES.map(line), tui];
}

/** Where notices go: a session's ui.notify, or undefined between sessions, when they wait. */
export function reportPatchesTo(to: ((message: string) => void) | undefined): void {
  registry.notify = to;
  if (to) for (const message of registry.waiting.splice(0)) to(message);
}

/** Give `feature` back to pi, once, with one notice. The notice goes out after the current call, never inside pi's render. */
function fallBack(feature: PatchFeature, reason: string): void {
  if (states.get(feature)?.state === "fell back") return;
  states.set(feature, { state: "fell back", reason });
  const message = `pi-tatui turned off its ${feature} (${reason}); pi ${VERSION} draws its own.`;
  const to = registry.notify;
  if (to) queueMicrotask(() => to(message));
  else registry.waiting.push(message);
}

/** Why the layer is off, or undefined when it is on: PI_TATUI_SAFE=1 or "patches": false. Read at each call. */
function layerOff(): string | undefined {
  if (process.env.PI_TATUI_SAFE === "1") return "PI_TATUI_SAFE=1";
  const text = settingsText();
  if (text === undefined) return undefined;
  try {
    return (JSON.parse(text) as { patches?: unknown } | null)?.patches === false ? `"patches": false` : undefined;
  } catch {
    // The settings file's own readers report what is wrong with it; the patches stay on.
    return undefined;
  }
}

/** Whether the patch layer may change pi. */
export function patchesAllowed(): boolean {
  return layerOff() === undefined;
}

/**
 * Whether `feature` may patch `target[method]`, which reads the members in `needs` too: the layer is
 * on and pi has them all. Records the patch as held, off, or fallen back with one notice.
 */
export function mayPatch(feature: PatchFeature, target: object | undefined, method: string, needs: readonly string[] = []): boolean {
  const plugin = pluginOfPatch(feature);
  const off = layerOff() ?? (plugin && !pluginEnabled(plugin.name) ? `"plugins.${plugin.name}": false` : undefined);
  if (off) {
    states.set(feature, { state: "off", reason: off });
    return false;
  }
  const owner = target?.constructor?.name || "the class it patches";
  const missing = target ? [method, ...needs].find((name) => typeof Reflect.get(target, name) !== "function") : method;
  if (missing) {
    fallBack(feature, target ? `pi has no ${owner}.${missing}` : `pi no longer exports ${owner}`);
    return false;
  }
  states.set(feature, { state: "held" });
  return true;
}

/** Run a patch's own code, unless the patch fell back; a throw makes it fall back. */
export function guardedCall(feature: PatchFeature, run: () => void): void {
  if (states.get(feature)?.state !== "held") return;
  try {
    run();
  } catch (error) {
    fallBack(feature, `it threw: ${(error as Error).message}`);
  }
}

/** A method that a patch replaced: the original pi's, the wrapper, and the way to put pi's back. */
export type Patched<T> = { original: T; wrapper: T; restore(): void };

/**
 * Replace `target[method]` with `wrap(original)`, guarded. Pi's own method is kept on the target
 * under `key`, so a reloaded extension wraps pi's method again rather than an earlier wrapper.
 * `restore()` puts pi's back unless a newer instance has wrapped it since. Undefined, with nothing
 * changed, when mayPatch() says no. A wrapper that throws is never taken off the prototype: another
 * extension may have wrapped it in turn. It calls pi's method instead, from that call on.
 */
export function patchMethod<T extends (...args: never[]) => unknown>(
  feature: PatchFeature,
  target: object | undefined,
  method: string,
  key: symbol,
  wrap: (original: T) => T,
  needs: readonly string[] = [],
): Patched<T> | undefined {
  if (!mayPatch(feature, target, method, needs) || !target) return undefined;
  const slots = target as Record<PropertyKey, unknown>;
  const original = (slots[key] ?? slots[method]) as T;
  slots[key] = original;
  const own = wrap(original);
  const wrapper = function (this: unknown, ...args: Parameters<T>) {
    if (states.get(feature)?.state !== "held") return original.apply(this, args);
    try {
      return own.apply(this, args);
    } catch (error) {
      fallBack(feature, `${method} threw: ${(error as Error).message}`);
      return original.apply(this, args);
    }
  } as T;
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
