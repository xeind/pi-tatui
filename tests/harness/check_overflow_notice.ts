// Check card overflow-retry-notice on rare-states.ts: when the context fills mid-turn, pi compacts with
// reason "overflow" and runs the turn again (willRetry). The row above the editor must name the cause in
// warning while compaction runs, then say the turn is retrying until the provider answers or pi settles.
// A threshold compaction keeps its plain "Compacting" row and leaves no retry row behind.
// After a provider error the row counts down the wait pi takes before it tries again.
// Every line fits 40, 80 and 120 columns.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_overflow_notice.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import rareStates from "../../rare-states.ts";

initTheme("nightingale");
const { theme } = await import(PI_THEME);

const handlers = new Map<string, Function[]>();
const pi: any = { on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]), registerCommand: () => {}, registerEntryRenderer: () => {}, appendEntry: () => {}, events: { on: () => () => {} } };
rareStates(pi);
const widgets = new Map<string, any>();
const tui = { requestRender: () => {} };
const ui: any = { theme, setWidget: (key: string, factory: any) => (factory ? widgets.set(key, factory(tui, theme)) : widgets.delete(key)) };
const ctx: any = { hasUI: true, ui, model: undefined, getContextUsage: () => undefined };
const fire = (name: string, event: unknown = {}) => handlers.get(name)?.forEach((f) => f(event, ctx));
/** session_before_compact and session_compact events for a compaction from `n` tokens. */
const before = (reason: string, willRetry: boolean, n: number) => ({ reason, willRetry, preparation: { tokensBefore: n } });
const done = (reason: string, willRetry: boolean, n: number) => ({ reason, willRetry, compactionEntry: { tokensBefore: n } });

const STYLE = /\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g;
const plain = (line: string) => line.replace(STYLE, "");
const lines = (width = 80): string[] => widgets.get("rare-states")?.render(width) ?? [];
/** The foreground code in force where `text` starts in `line`. */
function fgAt(line: string, text: string): string | undefined {
  let fg: string | undefined;
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    if (part.startsWith("\x1b[")) {
      if (/^\x1b\[(0|39)?m$/.test(part)) fg = undefined;
      else if (part.startsWith("\x1b[38;") || /^\x1b\[(3[0-7]|9[0-7])m$/.test(part)) fg = part;
    } else if (part.includes(text)) return fg;
  }
  return undefined;
}
function fitsEveryWidth(what: string) {
  for (const width of [40, 80, 120]) {
    for (const line of lines(width)) assert.ok(visibleWidth(line) <= width, `${what}: a line is ${visibleWidth(line)} wide at ${width}`);
  }
}
const warning = theme.getFgAnsi("warning");

fire("session_start");

// 1. Overflow: the row names the cause in warning, with the count before.
fire("session_before_compact", before("overflow", true, 184_000));
let row = lines()[0] ?? "";
assert.match(plain(row), /Context full · compacting/, `overflow names the cause: ${plain(row)}`);
assert.match(plain(row), /184k tokens/, "and the count before");
assert.equal(fgAt(row, "Context full"), warning, "the cause is in warning");
fitsEveryWidth("overflow compacting");

// 2. Compaction done and the turn runs again: the row says so.
fire("session_compact", done("overflow", true, 184_000));
row = lines()[0] ?? "";
assert.match(plain(row), /Context full · retrying the turn/, `after compaction the turn is retrying: ${plain(row)}`);
fitsEveryWidth("retrying the turn");

// 3. The provider answers: the retry row goes.
fire("after_provider_response", { status: 200, headers: {} });
assert.deepEqual(lines(), [], "the retry row goes once the provider answers");

// 4. Same again, but pi settles without a provider response (an aborted retry).
fire("session_before_compact", before("overflow", true, 150_000));
fire("session_compact", done("overflow", true, 150_000));
assert.match(plain(lines()[0] ?? ""), /retrying the turn/);
fire("agent_settled");
assert.deepEqual(lines(), [], "the retry row goes when pi settles");

// 5. A threshold compaction is plain "Compacting", and leaves nothing behind.
fire("session_before_compact", before("threshold", false, 120_000));
row = lines()[0] ?? "";
assert.match(plain(row), /Compacting/);
assert.doesNotMatch(plain(row), /Context full/, "a threshold compaction names no overflow");
fire("session_compact", done("threshold", false, 120_000));
assert.deepEqual(lines(), [], "no retry row after a threshold compaction");

// 6. An overflow compaction that will not retry the turn leaves nothing behind.
fire("session_before_compact", before("overflow", false, 190_000));
fire("session_compact", done("overflow", false, 190_000));
assert.deepEqual(lines(), [], "no retry row when pi will not retry");

// 7. A provider error: the row counts down the wait pi takes, which ignores the retry-after header
// unless settings.json turns the provider's own retries on.
const failed = (headers: Record<string, string>) => fire("after_provider_response", { status: 429, headers });
const seconds = () => Number(/retry in ([\d.]+)s/.exec(plain(lines()[0] ?? ""))?.[1]);
for (const [attempt, headers] of [{ "retry-after": "30" }, {}, { "retry-after": "1" }].entries()) {
  failed(headers as Record<string, string>);
  const wait = 2 * 2 ** attempt;
  assert.ok(seconds() <= wait && seconds() > wait - 1, `attempt ${attempt + 1} waits ${wait} s in pi; the row says ${plain(lines()[0] ?? "")}`);
}
fire("agent_settled");
const agentDir = mkdtempSync(join(tmpdir(), "overflow-notice-"));
const fixtureDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ retry: { provider: { maxRetries: 2 } } }));
fire("session_start");
failed({ "retry-after": "30" });
assert.ok(seconds() > 29, `with provider retries on, the header is the wait; the row says ${plain(lines()[0] ?? "")}`);
fire("agent_settled");
process.env.PI_CODING_AGENT_DIR = fixtureDir;
rmSync(agentDir, { recursive: true });
fire("session_start");

// 8. Frame cost of the overflow row at 120 columns: p95 under 8 ms (it is one line).
fire("session_before_compact", before("overflow", true, 184_000));
const costs: number[] = [];
for (let i = 0; i < 2_000; i++) {
  const start = performance.now();
  lines(120);
  costs.push(performance.now() - start);
}
costs.sort((a, b) => a - b);
const p95 = costs[Math.floor(costs.length * 0.95)];
assert.ok(p95 < 8, `the overflow row costs ${p95.toFixed(3)} ms at p95`);

console.log(`ok · overflow compaction names the cause, then says the turn is retrying, then clears (row p95 ${p95.toFixed(3)} ms)`);
fire("session_shutdown");
process.exit(0);
