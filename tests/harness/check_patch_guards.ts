// The patch layer: pi-tatui's patches of pi's private internals (pi-patches.ts), apart from its core.
//   - PI_TATUI_SAFE=1, or "patches": false in compact-tool-rows.json, turns the whole layer off:
//     loading pi-tatui and starting a session leaves every patched prototype as pi made it, while the
//     core (tool rows, widgets, commands) still registers;
//   - with the layer on, every patch is in place, and a session shutdown gives pi its methods back
//     (all but the fullscreen input hook, which stays installed and idle by design).
// The rare-states compaction patch is not covered yet.
// Usage, from this folder: node --import ./register.mjs check_patch_guards.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssistantMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { Markdown, TruncatedText, TuiAltScreen } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import rows from "../../compact-tool-rows/index.ts";
import userMessageBar from "../../user-message-bar.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");

type Slot = { name: string; proto: Record<string, unknown>; method: string; restored: boolean };
const slot = (name: string, proto: object, method: string, restored = true): Slot => ({ name, proto: proto as Record<string, unknown>, method, restored });
const SLOTS: Slot[] = [
  slot("prompt bar", UserMessageComponent.prototype, "render"),
  slot("queued messages", TruncatedText.prototype, "render"),
  slot("thinking line", AssistantMessageComponent.prototype, "render"),
  slot("code panel", Markdown.prototype, "renderToken"),
  slot("code copy", TuiAltScreen.prototype, "getActiveSelectionText"),
  slot("fullscreen hover", TuiAltScreen.prototype, "handleTerminalInput", false),
];
const pristine = new Map(SLOTS.map((s) => [s, s.proto[s.method]]));

/** Load both extensions on a fake pi, start a session, and report what they patched and registered. */
function run(): { patched: string[]; renderers: number; shutdown: () => string[] } {
  const handlers = new Map<string, Function[]>();
  let renderers = 0;
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: () => {},
    registerTool: () => {},
    registerMessageRenderer: () => {},
    registerEntryRenderer: () => {},
    registerToolRenderer: () => renderers++,
    appendEntry: () => {},
    getThinkingLevel: () => "medium",
  };
  const ui = {
    theme,
    setWidget: () => {},
    notify: () => {},
    onTerminalInput: () => () => {},
    setWorkingMessage: () => {},
    setWorkingIndicator: () => {},
    setStatus: () => {},
  };
  const ctx = { hasUI: true, ui, sessionManager: { getBranch: () => [] } };
  rows(pi);
  userMessageBar(pi);
  for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);
  const changed = () => SLOTS.filter((s) => s.proto[s.method] !== pristine.get(s)).map((s) => s.name);
  return {
    patched: changed(),
    renderers,
    shutdown: () => {
      for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
      return SLOTS.filter((s) => s.restored && s.proto[s.method] !== pristine.get(s)).map((s) => s.name);
    },
  };
}

const failures: string[] = [];
const report: string[] = [];

// Off first, on pristine prototypes: the fullscreen hook stays installed once on.
process.env.PI_TATUI_SAFE = "1";
let result = run();
if (result.patched.length) failures.push(`PI_TATUI_SAFE=1 still patched: ${result.patched.join(", ")}`);
if (result.renderers === 0) failures.push("PI_TATUI_SAFE=1 also turned the core off: no tool renderer");
result.shutdown();
report.push(`PI_TATUI_SAFE=1: ${result.patched.length} patched, ${result.renderers} tool renderers`);
delete process.env.PI_TATUI_SAFE;

const agentDir = mkdtempSync(join(tmpdir(), "patch-guards-"));
writeFileSync(join(agentDir, "compact-tool-rows.json"), JSON.stringify({ patches: false }));
const home = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
result = run();
if (result.patched.length) failures.push(`"patches": false still patched: ${result.patched.join(", ")}`);
if (result.renderers === 0) failures.push('"patches": false also turned the core off');
result.shutdown();
report.push(`"patches": false: ${result.patched.length} patched, ${result.renderers} tool renderers`);
if (home === undefined) delete process.env.PI_CODING_AGENT_DIR;
else process.env.PI_CODING_AGENT_DIR = home;
rmSync(agentDir, { recursive: true });

result = run();
const missing = SLOTS.map((s) => s.name).filter((name) => !result.patched.includes(name));
if (missing.length) failures.push(`with the layer on, not patched: ${missing.join(", ")}`);
const left = result.shutdown();
if (left.length) failures.push(`after shutdown, still patched: ${left.join(", ")}`);
report.push(`on: ${result.patched.length} of ${SLOTS.length} patched, ${left.length} left after shutdown`);

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${report.join("; ")}`);
process.exit(failures.length ? 1 : 0);
