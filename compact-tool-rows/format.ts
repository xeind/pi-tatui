// Pure text and grouping logic for compact-tool-rows. No pi runtime imports, so node:test can load it.
import { landsAtOnce, spinnerMs } from "../tui-bridge/frame-clock.ts";
import { loadedTui } from "../tui-bridge/paint-frame.ts";
import { brailleGlyphs } from "./braille-dots.ts";
import { COMMAND_VERBS, withoutLeadingCd } from "./command-format.ts";
import { PLAN_TOOL } from "./plan-format.ts";

export { describeCommand, withoutLeadingCd, type CommandView } from "./command-format.ts";

export type CallStatus = "running" | "done" | "failed";

/** Tools drawn as compact rows. Other tools keep their own renderer and end a run. */
export const COMPACT_TOOLS = new Set([
  "bash",
  "read",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
  "lsp_definition",
  "lsp_diagnostics",
  "lsp_hover",
  "lsp_references",
  "lsp_symbols",
  "web_explore",
]);

type Part = { type: string; text?: string; thinking?: string; id?: string; name?: string };
export type TranscriptMessage = { role: string; content?: unknown };

/** The run of compact tool calls that is open at the end of the transcript read so far. */
export type RunState = { leader: string | undefined };

const visible = (part: Part): boolean =>
  (part.type === "text" && (part.text ?? "").trim() !== "") ||
  (part.type === "thinking" && (part.thinking ?? "").trim() !== "");

/**
 * Assign each compact tool call in one message to a run, keyed by the run's first call id.
 * Visible text, thinking, another tool's row, and any non-assistant message except a tool
 * result end the open run. Returns the run state after the message.
 */
export function foldMessage(state: RunState, message: TranscriptMessage, runs: Map<string, string>): RunState {
  if (message.role === "toolResult") return state;
  if (message.role !== "assistant" || !Array.isArray(message.content)) return { leader: undefined };
  let leader = state.leader;
  for (const part of message.content as Part[]) {
    if (part.type === "toolCall" && typeof part.id === "string") {
      // A plan update draws nothing in the transcript, so it does not split a run.
      if (part.name === PLAN_TOOL) continue;
      if (!COMPACT_TOOLS.has(part.name ?? "")) {
        leader = undefined;
        continue;
      }
      leader ??= part.id;
      runs.set(part.id, leader);
    } else if (visible(part)) {
      leader = undefined;
    }
  }
  return { leader };
}

/** First word of each command in a shell line, keeping pipes: "rg -n x | head -3; git log" -> "rg | head; git". */
export function commandSummary(command: string): string {
  // Quoted text becomes a placeholder word so separators inside quotes do not split.
  const unquoted = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "Q");
  // A lone & ends a command, but not inside a redirection such as 2>&1 or &>file.
  const pieces = unquoted.split(/(\|\||&&|\||;|\n|(?<![<>])&(?!>))/);
  let summary = "";
  let pendingSeparator = "";
  for (let i = 0; i < pieces.length; i += 2) {
    const program = pieces[i]
      .replace(/[(){}]/g, " ")
      .trim()
      .split(/\s+/)
      .find((word) => word !== "" && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
    if (program) {
      summary += pendingSeparator + program.replace(/^.*\//, "");
      pendingSeparator = "";
    }
    const separator = pieces[i + 1];
    if (separator !== undefined && summary !== "") {
      pendingSeparator = separator === "|" ? " | " : "; ";
    }
  }
  return summary;
}


/**
 * A path cut to `width` cells, measured by `cells`, keeping its end: "…/animation-demos/README.md", then
 * "…/README.md", then the name alone. Only a name wider than the room is cut at its end.
 */
export function fitPath(path: string, width: number, cells: (text: string) => number): string {
  if (cells(path) <= width) return path;
  const parts = path.split("/");
  for (let from = 1; from < parts.length; from++) {
    const tail = `…/${parts.slice(from).join("/")}`;
    if (cells(tail) <= width) return tail;
  }
  const name = parts[parts.length - 1];
  if (cells(name) <= width) return name;
  let cut = "";
  for (const char of name) {
    if (cells(`${cut}${char}…`) > width) break;
    cut += char;
  }
  return `${cut}…`;
}

/** "~/x" for paths under home, "x" for paths under cwd. */
export function shortPath(path: string, cwd: string, home: string): string {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  if (home && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`;
  return path;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** The row's summary and location columns for one tool call. */
export function callColumns(
  toolName: string,
  args: Record<string, unknown>,
  cwd: string,
  home: string,
): { summary: string; location: string } {
  const path = shortPath(str(args.path), cwd, home);
  switch (toolName) {
    case "bash":
      return { summary: commandSummary(withoutLeadingCd(str(args.command))), location: "" };
    case "read": {
      const offset = typeof args.offset === "number" ? args.offset : undefined;
      const limit = typeof args.limit === "number" ? args.limit : undefined;
      const range = offset !== undefined || limit !== undefined
        ? `:${offset ?? 1}${limit !== undefined ? `-${(offset ?? 1) + limit - 1}` : ""}`
        : "";
      return { summary: `${path}${range}`, location: "" };
    }
    case "edit":
    case "write":
      return { summary: path, location: "" };
    case "grep":
    case "find":
      return { summary: str(args.pattern), location: shortPath(str(args.path) || ".", cwd, home) };
    case "ls":
      return { summary: shortPath(str(args.path) || ".", cwd, home), location: "" };
    case "web_explore":
      return { summary: str(args.query).split("\n")[0], location: "" };
    default: {
      const symbol = str(args.symbol);
      return { summary: symbol || path, location: symbol ? path : "" };
    }
  }
}

/**
 * How slow a duration is, from 0 (not worth a glance) to 1 (very slow), on a logarithmic scale:
 * 0 up to `coolMs`, 0.5 at `warmMs`, 1 from `hotMs`.
 */
export function durationHeat(ms: number | undefined, coolMs: number, warmMs: number, hotMs: number): number {
  if (ms === undefined || ms <= coolMs) return 0;
  if (ms >= hotMs) return 1;
  const between = (low: number, high: number) => Math.log(ms / low) / Math.log(high / low);
  return ms < warmMs ? 0.5 * between(coolMs, warmMs) : 0.5 + 0.5 * between(warmMs, hotMs);
}

const WAVE_PERIOD_MS = 1_200;
/** Braille dot bits of one cell's left and right column, from the top row to the bottom row. */
const WAVE_LEFT = [0x01, 0x02, 0x04, 0x40];
const WAVE_RIGHT = [0x08, 0x10, 0x20, 0x80];

/** How far the wave's phase falls behind from one dot column to the next, in radians. */
const WAVE_COLUMN_LAG = 0.85;

/**
 * The glyph of a running line at `ms`: `cells` braille cells holding a sine wave that travels left
 * to right, one dot in each dot column. `crest` is how near the cell is to the wave's top, 0 to 1.
 */
export function waveCells(
  ms: number,
  cells: number,
  periodMs = WAVE_PERIOD_MS,
  columnLag = WAVE_COLUMN_LAG,
): { glyph: string; crest: number }[] {
  const phase = (ms / periodMs) * 2 * Math.PI;
  const height = (column: number) => (Math.sin(phase - column * columnLag) + 1) / 2;
  const heights = Array.from({ length: cells * 2 }, (_, column) => height(column));
  return brailleGlyphs(heights.map((h) => 1 << (3 - Math.round(h * 3)))).map((glyph, cell) => ({ glyph, crest: Math.max(heights[2 * cell], heights[2 * cell + 1]) }));
}

const ORBIT = [0x01, 0x08, 0x10, 0x20, 0x80, 0x40, 0x04, 0x02];

/**
 * The one-cell glyph of a running row at `ms`. Rows that run side by side each take a `variant`, so
 * they move differently and can be told apart: a travelling wave, an orbiting dot, columns that fill
 * and drain, a bar that bounces, two dots that cross, and dots that fall. Every variant repeats
 * once in WAVE_PERIOD_MS and is always a single braille cell.
 */
export function runningGlyph(at: number, variant = 0): string {
  const ms = spinnerMs(at);
  const turn = (((ms % WAVE_PERIOD_MS) + WAVE_PERIOD_MS) % WAVE_PERIOD_MS) / WAVE_PERIOD_MS;
  const swing = (lag: number) => Math.round(((Math.sin(turn * 2 * Math.PI - lag) + 1) / 2) * 3);
  let bits: number;
  switch (((variant % RUNNING_VARIANTS) + RUNNING_VARIANTS) % RUNNING_VARIANTS) {
    case 1:
      bits = ORBIT[Math.floor(turn * ORBIT.length)];
      break;
    case 2: {
      const height = 1 + swing(0);
      bits = [...WAVE_LEFT, ...WAVE_RIGHT].filter((_, index) => 3 - (index % 4) < height).reduce((a, b) => a | b, 0);
      break;
    }
    case 3:
      bits = WAVE_LEFT[3 - swing(0)] | WAVE_RIGHT[3 - swing(0)];
      break;
    case 4:
      bits = WAVE_LEFT[3 - swing(0)] | WAVE_RIGHT[swing(0)];
      break;
    case 5:
      bits = WAVE_LEFT[Math.floor(turn * 4)] | WAVE_RIGHT[Math.floor(((turn + 0.5) % 1) * 4)];
      break;
    default:
      bits = WAVE_LEFT[3 - swing(0)] | WAVE_RIGHT[3 - swing(WAVE_COLUMN_LAG)];
  }
  return String.fromCodePoint(0x2800 + bits);
}

export const RUNNING_VARIANTS = 6;

/** A running call shows no timer until it has run this long, so a fast call never flashes one. */
export const TIMER_APPEARS_MS = 1_000;

/** The timer of a call that is still running: empty until TIMER_APPEARS_MS, then as formatDuration. */
export function formatRunningDuration(ms: number | undefined): string {
  return ms === undefined || ms < TIMER_APPEARS_MS ? "" : formatDuration(ms);
}

/** Which characters of `after` differ from `before` at the same place; all of them without a `before`. */
export function changedCharacters(before: string | undefined, after: string): boolean[] {
  const old = before === undefined ? undefined : [...before];
  return [...after].map((character, index) => old === undefined || character !== old[index]);
}

/**
 * Which characters of `after` are new: the stretch between the start and the end both texts share.
 * A count that grows a digit ("9 commands" to "10 commands") lights the count, not what follows it.
 * Without a `before` nothing lights: a new row appears instead.
 */
export function changedSpan(before: string | undefined, after: string): boolean[] {
  const next = [...after];
  if (before === undefined) return next.map(() => false);
  const old = [...before];
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  return next.map((_, index) => index >= start && index < next.length - end);
}

export const SETTLE_STEPS = 8;

/**
 * How bright text that changed `sinceMs` ago still is: SETTLE_STEPS at the change, easing out to 0
 * at `spanMs` on tui's ease-out curve (its own copy until tui has loaded). It falls fast at first,
 * so the text is readable in its own colour early.
 */
export function settleLevel(sinceMs: number, spanMs: number): number {
  // Reduced or no motion: every landing, ease and fade is already over.
  if (landsAtOnce()) return 0;
  if (sinceMs <= 0) return SETTLE_STEPS;
  if (sinceMs >= spanMs) return 0;
  const easeOut = loadedTui()?.easeOut ?? ((t: number) => 1 - (1 - t) ** 3);
  return Math.round((1 - easeOut(sinceMs / spanMs)) * SETTLE_STEPS);
}

/** Each changed character settles over this long, starting STAGGER_STEP_MS after the one before it. */
const STAGGER_SETTLE_MS = 160;
const STAGGER_STEP_MS = 30;
/** The last changed character starts settling no later than this, so the whole run ends by 280 ms. */
const STAGGER_SPREAD_MS = 120;

/** How bright the changed character `order` (0 is the leftmost) of `count` still is, `sinceMs` after the text landed. */
export function staggerLevel(sinceMs: number, order: number, count: number): number {
  const step = count > 1 ? Math.min(STAGGER_STEP_MS, STAGGER_SPREAD_MS / (count - 1)) : 0;
  return settleLevel(sinceMs - order * step, STAGGER_SETTLE_MS);
}

/** "21ms", "1.5s", "12s", "3m 05s". Empty without a duration. */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  // From 9 950 ms on, one decimal would round up to "10.0s".
  if (ms < 9_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export type CallKind = "command" | "file" | "search" | "edit" | "web";

export function callKind(toolName: string): CallKind {
  if (toolName === "bash") return "command";
  if (toolName === "read" || toolName === "ls") return "file";
  if (toolName === "edit" || toolName === "write") return "edit";
  return toolName === "web_explore" ? "web" : "search";
}

/** Neighbouring calls of one kind, drawn as one line. `ids[0]` names the group. */
export type CallGroup = { kind: CallKind; ids: string[] };

/**
 * Commands keep one row each unless `groupCommands`: a row of several can only be opened by a
 * click, and pi takes clicks in fullscreen mode alone.
 */
export function groupCalls(calls: { id: string; toolName: string }[], groupCommands = false): CallGroup[] {
  const groups: CallGroup[] = [];
  for (const call of calls) {
    const kind = callKind(call.toolName);
    const last = groups[groups.length - 1];
    if (last?.kind === kind && (kind !== "command" || groupCommands)) last.ids.push(call.id);
    else groups.push({ kind, ids: [call.id] });
  }
  return groups;
}

/**
 * One word for each kind of call. It has no tense and never changes: the glyph before it says
 * whether the call runs, ended or failed.
 */
const GROUP_WORDS: Record<CallKind, { verb: string; many: string }> = {
  command: { verb: "run", many: "commands" },
  file: { verb: "read", many: "files" },
  search: { verb: "find", many: "searches" },
  edit: { verb: "edit", many: "files" },
  web: { verb: "fetch", many: "searches" },
};

/** Width of the verb column: the longest verb, so what follows lines up from one group to the next. */
export const VERB_COLUMN = Math.max(...Object.values(GROUP_WORDS).map((words) => words.verb.length), ...COMMAND_VERBS.map((verb) => verb.length));

/**
 * A group's line as a verb and the rest: "run" + "ls -la", "run" + "4 commands · ls -la" (the
 * latest), "read" + "2 files · a.ts, b.ts". `summaries` holds one entry per call, in order.
 */
export function groupText(kind: CallKind, summaries: string[]): { verb: string; rest: string } {
  const words = GROUP_WORDS[kind];
  const verb = words.verb;
  if (kind === "file" || kind === "edit") {
    // A call whose arguments are still streaming has no name yet: it counts, but is not listed.
    // Several calls on one file (two ranges of a read, two edits) are one file: the ranges are dropped.
    const fileOf = (name: string) => (summaries.length > 1 ? name.replace(/:\d+(-\d+)?$/, "") : name);
    const names = [...new Set(summaries.filter((name) => name !== "").map(fileOf))];
    const count = names.length + summaries.filter((name) => name === "").length;
    return { verb, rest: count === 1 ? names.join() : [`${count} ${words.many}`, ...(names.length ? [names.join(", ")] : [])].join(" · ") };
  }
  const latest = summaries[summaries.length - 1] ?? "";
  return { verb, rest: summaries.length === 1 ? latest : `${summaries.length} ${words.many} · ${latest}` };
}

/** A shell command on one line: "ls -la\n  /tmp" -> "ls -la /tmp". */
export function commandLine(command: string): string {
  return command.trim().split(/\s*\n\s*/).join(" ");
}

// The sweep's timing lives in tui-bridge, so its sweep painter needs nothing from these rows.
export { SHIMMER_STEPS, shimmerLevel } from "../tui-bridge/shimmer-level.ts";

/**
 * The lines that say most about a failure, most telling first. A traceback ends with its
 * exception, so that tier takes its last match; the others take their first.
 */
const ERROR_TIERS: { pattern: RegExp; pick: "first" | "last" }[] = [
  {
    pattern: /\bHTTP(?:\/[\d.]+)?\s+[45]\d\d\b|\b(?:GET|POST|PUT|PATCH|DELETE|HEAD)\b.*\b[45]\d\d\b|returned error: [45]\d\d\b|\bE(?:CONNREFUSED|TIMEDOUT|NOTFOUND)\b/,
    pick: "first",
  },
  { pattern: /net::ERR_\w+|\bTimeoutError:|\blocator\.\w+:|strict mode violation|Target (?:page, context or browser )?(?:has been )?closed/, pick: "first" },
  { pattern: /\b\w*(?:Error|Exception):|\berror TS\d+:|\bpanic:|\bfatal:/, pick: "last" },
  { pattern: /command not found|No such file|Permission denied|\bENOENT\b/, pick: "first" },
];

/** Lines that frame an error without saying what it was. */
const BOILERPLATE = /^Traceback \(most recent call last\)|^npm (?:notice|warn)\b|^% Total\s+% Received|^Dload\s+Upload|^[\d\s.kMG:%-]+$|^\(no output\)$|^Command exited with code \d+$/;

/** Why a call failed, in one line: "exit 2 · rg: src: No such file". */
export function errorSummary(toolName: string, output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  let reason: string | undefined;
  for (const { pattern, pick } of ERROR_TIERS) {
    const matches = lines.filter((line) => pattern.test(line));
    reason = pick === "first" ? matches[0] : matches.at(-1);
    if (reason) break;
  }
  reason ??= lines.find((line) => !BOILERPLATE.test(line));
  const exit = toolName === "bash" ? /Command exited with code (\d+)\s*$/.exec(output)?.[1] : undefined;
  return [exit ? `exit ${exit}` : "", reason ?? ""].filter(Boolean).join(" · ");
}

export type OutputKind = "plain" | "error" | "warning" | "success" | "location";

// Program output has no grammar, so a line is coloured by the words that mark its meaning.
const LINE_KINDS: [RegExp, OutputKind][] = [
  [/\b(FAIL(ED|URE)?|ERROR|Traceback|panic)\b|\bfatal:|\b[Ee]rror(:|\[)|exited with code [1-9]/, "error"],
  [/\b(WARN(ING)?)\b|\b[Ww]arning(:|\[)/, "warning"],
  [/\b(PASS(ED)?|passed|OK|SUCCESS|succeeded)\b|[✓✔]/, "success"],
];
/** A file with a line number: "src/auth.ts:12:5", "./hello.py:1". */
const LOCATION = /(?<![\w\\])(?:~|\.{1,2})?\/?[\w.@-]+(?:\/[\w.@-]+)*\.[A-Za-z]\w*:\d+(?::\d+)?/g;

/** One line of program output as coloured parts: the line's kind, with file locations set apart. */
export function outputSpans(line: string): { text: string; kind: OutputKind }[] {
  const kind = LINE_KINDS.find(([pattern]) => pattern.test(line))?.[1] ?? "plain";
  const spans: { text: string; kind: OutputKind }[] = [];
  let from = 0;
  for (const match of line.matchAll(LOCATION)) {
    if (match.index > from) spans.push({ text: line.slice(from, match.index), kind });
    spans.push({ text: match[0], kind: "location" });
    from = match.index + match[0].length;
  }
  if (from < line.length) spans.push({ text: line.slice(from), kind });
  return spans;
}

export type DiffCounts = { added: number; removed: number };

/** Lines an edit diff adds and removes. */
export function diffCounts(diff: string): DiffCounts {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { added, removed };
}
