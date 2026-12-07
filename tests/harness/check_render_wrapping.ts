// Exhaustive check: the render wrappers of rare-states.ts and user-message-bar.ts after every order of
// extension loads and shutdowns, up to three instances (90 orders, every prefix checked).
//
// Each of those extensions replaces a pi component's prototype `render` when its factory runs, and puts
// pi's own render back on session_shutdown, unless a newer instance has wrapped it since. The promise,
// checked after every step of every order:
//   P1 one layer  — the original kept on the prototype is pi's own render, never a wrapper, so a wrapper
//                   never calls another wrapper (no doubled prompt bar, no line drawn twice);
//   P2 live       — while any instance is loaded, render is the wrapper of a loaded instance
//                   (a shut-down instance's wrapper has no UI and silently draws pi's default);
//   P3 restored   — once every instance has shut down, render is pi's own again and the key is gone.
// Pi itself runs these in sequence (`agent-session.js` reload: shutdown, then load); orders where two
// instances are loaded at once are checked too and reported separately.
//
// Usage, from this folder: node --import ./register.mjs check_render_wrapping.ts [variant]
//   variant: none (default) | no-saved-original | no-newer-guard | no-restore — breaks one safeguard on purpose,
//   to show the check fails without it.
import assert from "node:assert/strict";
import { CompactionSummaryMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { TruncatedText } from "@earendil-works/pi-tui";
import rareStates from "../../rare-states.ts";
import userMessageBar from "../../user-message-bar.ts";

const variant = process.argv[2] ?? "none";
type Target = { name: string; proto: Record<PropertyKey, unknown>; method: string; key: symbol; factory: (pi: any) => void };
/** A prototype as a plain record: the check reads and writes its method and its saved-original key by name. */
const slots = (proto: object): Record<PropertyKey, unknown> => proto as Record<PropertyKey, unknown>;
const targets: Target[] = [
  { name: "compaction", proto: slots(CompactionSummaryMessageComponent.prototype), method: "render", key: Symbol.for("rare-states:compaction-render"), factory: rareStates },
  { name: "compaction click", proto: slots(CompactionSummaryMessageComponent.prototype), method: "handleMouse", key: Symbol.for("rare-states:compaction-mouse"), factory: rareStates },
  { name: "user message", proto: slots(UserMessageComponent.prototype), method: "render", key: Symbol.for("user-message-bar:original-render"), factory: userMessageBar },
  { name: "queued message", proto: slots(TruncatedText.prototype), method: "render", key: Symbol.for("user-message-bar:original-queued-render"), factory: userMessageBar },
];
const factories = [...new Set(targets.map((t) => t.factory))];
const original = new Map(targets.map((t) => [t, t.proto[t.method]]));

/** One loaded extension instance: its event handlers, and the wrapper it installed on each target. */
type Instance = { handlers: Map<string, Function[]>; wrappers: Map<Target, unknown> };

function load(): Instance {
  const handlers = new Map<string, Function[]>();
  const wrappers = new Map<Target, unknown>();
  const pi = { on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]), registerCommand: () => {}, registerEntryRenderer: () => {}, appendEntry: () => {}, events: { on: () => () => {} } };
  for (const factory of factories) {
    const before = new Map(targets.map((t) => [t, t.proto[t.method]]));
    // The broken variants undo one safeguard right before the factory runs.
    if (variant === "no-saved-original") for (const t of targets) if (t.factory === factory) delete t.proto[t.key];
    factory(pi);
    for (const t of targets) if (t.factory === factory && t.proto[t.method] !== before.get(t)) wrappers.set(t, t.proto[t.method]);
  }
  return { handlers, wrappers };
}

function shutdown(instance: Instance): void {
  const saved = new Map(targets.map((t) => [t, t.proto[t.method]]));
  // no-restore: the shutdown handlers never run, as if an instance forgot to put pi's render back.
  if (variant !== "no-restore") for (const f of instance.handlers.get("session_shutdown") ?? []) f({}, {});
  if (variant === "no-newer-guard") {
    // Restore as if the "a newer instance has wrapped it; leave it" check were missing.
    for (const t of targets) if (saved.get(t) !== instance.wrappers.get(t)) t.proto[t.method] = original.get(t);
  }
}

function reset(): void {
  for (const t of targets) {
    t.proto[t.method] = original.get(t);
    delete t.proto[t.key];
  }
}

/** Every order of L0..Ln-1 and S0..Sn-1 with each Li before its Si. */
function orders(n: number): string[][] {
  const out: string[][] = [];
  const walk = (seq: string[], loaded: Set<number>, closed: Set<number>) => {
    if (closed.size === n) return out.push(seq);
    for (let i = 0; i < n; i++) {
      if (!loaded.has(i)) walk([...seq, `L${i}`], new Set([...loaded, i]), closed);
      else if (!closed.has(i)) walk([...seq, `S${i}`], loaded, new Set([...closed, i]));
    }
  };
  walk([], new Set(), new Set());
  return out;
}

const sequential = (seq: string[]) => seq.every((step, i) => (step[0] === "L" ? i === 0 || seq[i - 1][0] === "S" : true));
const failures: string[] = [];
let steps = 0;
let ordersChecked = 0;
for (const n of [1, 2, 3]) {
  for (const seq of orders(n)) {
    ordersChecked++;
    reset();
    const live = new Map<number, Instance>();
    for (let s = 0; s < seq.length; s++) {
      const [kind, index] = [seq[s][0], Number(seq[s].slice(1))];
      if (kind === "L") live.set(index, load());
      else {
        const instance = live.get(index);
        if (instance) shutdown(instance);
        live.delete(index);
      }
      steps++;
      const at = `${sequential(seq) ? "sequential" : "overlapping"} ${seq.slice(0, s + 1).join(" ")}`;
      for (const t of targets) {
        const saved = t.proto[t.key];
        const liveWrappers = [...live.values()].map((inst) => inst.wrappers.get(t));
        if (saved !== undefined && saved !== original.get(t)) failures.push(`P1 ${t.name}: the kept original is a wrapper, after ${at}`);
        if (live.size > 0 && !liveWrappers.includes(t.proto[t.method])) failures.push(`P2 ${t.name}: render is not a loaded instance's wrapper, after ${at}`);
        if (live.size === 0 && (t.proto[t.method] !== original.get(t) || saved !== undefined)) failures.push(`P3 ${t.name}: not restored, after ${at}`);
      }
    }
  }
}
reset();
const real = failures.filter((f) => f.includes("sequential"));
console.log(`${ordersChecked} orders, ${steps} steps, ${targets.length} targets · ${failures.length} failures (${real.length} in sequential orders)`);
for (const line of [...new Set(failures.map((f) => f.replace(/, after .*/, "")))]) {
  const first = failures.find((f) => f.startsWith(line));
  console.log(`  ${first}`);
}
// Overlapping orders fail P2 today: with two instances loaded, the newer one shutting down first puts
// pi's render back and the older one loses its wrapper. Pi 1.8.0 never loads two at once, so this is a
// known finding, printed above and not failed on; it would matter if pi ever overlapped runtimes.
assert.equal(real.length, 0, "a sequential order, the one pi runs, breaks the wrapping");
process.exit(0);
