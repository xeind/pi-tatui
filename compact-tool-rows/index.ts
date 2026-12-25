// Compact tool rows: in each run of tool calls with nothing visible between them, neighbouring
// calls of one kind are drawn as one line: "Ran 4 commands (+3 · ls -la)". Click a line to list
// its calls; click a call to open its input and output in a panel under it (one panel per run).
// /tool-calls opens the same detail from the keyboard, and app.tools.expand (Ctrl+O) still
// switches to pi's full output.
// subagent-tree.ts draws the subagents tool the same way, one row per agent, and plan-steps.ts
// adds the update_plan tool with its checklist above the editor.
//
// Pi puts a blank line above every tool row, so the first call of a run draws the whole list
// and the other calls of the run draw nothing.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { getLanguageFromPath, highlightCode } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Color, Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { FRAME_MS, currentMotion, historyIsStill, holdState, landsAtOnce, probeLine, runFrames, scrolledAway, stopFrames } from "./frame-clock.ts";
import {
  PANEL_ROWS,
  blend,
  LONG_CALL_MS,
  SETTLE_MS,
  settleText,
  boxLines,
  type BoxMarks,
  emphasisColor,
  shimmer,
  heatText,
  hoverLine,
  hoveredLine,
  withRowBackground,
  panelNote,
  runningText,
  recededColor,
  rowTheme,
  runningTimer,
  runningTimerColor,
  type SettleFade,
  landedParts,
  timeoutTimer,
  timeoutTimerColor,
  usualTimer,
  showsUsualDuration,
  loadTimerSettings,
  loadRowSettings,
  loadMotionSettings,
  outputStyle,
  rowOptions,
  finishesQuietly,
  groupsCommands,
  loadColorSettings,
  settingsPath,
  settledGlyph,
  statusGlyph,
  WIDE_GLYPH_COLUMNS,
  wideStatusGlyph,
  wavesTheme,
  watchPointer,
  truncatePlain,
  roleSegments,
  expandTabs,
  type Segment,
} from "./drawing.ts";
import { cleanValue } from "./control-codes.ts";
import { boxStatus, exitCodeOf, footerParts, shownSlice } from "./box-format.ts";
import { loadDurationHistory, recordRun, usualFor } from "./duration-history.ts";
import { TIMER_EASE_MS } from "./time-format.ts";
import { loadPhaseSettings, registerPhaseLine } from "./phase-line.ts";
import { registerTitleState } from "./title-state.ts";
import { loadPlanSettings, registerPlanSteps } from "./plan-steps.ts";
import { registerSettingsPicker } from "./settings-picker.ts";
import { registerSetupWizard } from "./setup-wizard.ts";
import { presetOf, settingsObject } from "./settings-picker-format.ts";
import { settingsProblems } from "./settings-schema.ts";
import { settingsFileText, settingsText, themeStatusLine } from "./themes.ts";
import { listPlugins, pluginEnabled } from "./plugins.ts";
import { toolRowDrawer } from "./tool-rows.ts";
import { loadTreeSettings, registerSubagentTree } from "./subagent-tree.ts";
import { loadLoaderSettings, loaderStyle, loaderText, packedLoader, toolLoader } from "./matrix-loaders.ts";
import { registerThinkingLine } from "./thinking-line.ts";
import { registerCodePanel } from "./code-panel.ts";
import { printedFile } from "./shell-format.ts";
import { patchStatusLines, reportPatchesTo } from "./pi-patches.ts";
import { loadTui } from "../tui-bridge/paint-frame.ts";
import { registerWorkflowSummary } from "./workflow-summary.ts";
import { registerChatAnimations } from "./chat-animation/entry.ts";
import { registerToasts, toastStatusLine } from "./toasts.ts";
import { registerChatAnimationTool } from "./chat-animation/tool.ts";
import { registerSessionDashboard } from "./chat-animation/session.ts";
import { type RowMark, markComponent, registerScrollbarMap, scrollbarMapStatusLines } from "./scrollbar-map.ts";
import type { MarkKind } from "./scrollbar-map-format.ts";
import { tagWords } from "./word-tags.ts";
import { registerWordMap } from "./word-map.ts";
import { registerWordInspector } from "./word-inspector.ts";
import type { WordHint } from "./word-tags-format.ts";
import {
  COMPACT_TOOLS,
  callColumns,
  commandLine,
  describeCommand,
  fitPath,
  diffCounts,
  type DiffCounts,
  errorSummary,
  foldMessage,
  changedCharacters,
  changedSpan,
  formatDuration,
  formatRunningDuration,
  settleLevel,
  SETTLE_STEPS,
  VERB_COLUMN,
  groupCalls,
  groupText,
  outputSpans,
  type OutputKind,
  type CallGroup,
  type CallKind,
  callKind,
  type CallStatus,
  type RunState,
  type TranscriptMessage,
} from "./format.ts";
import {
  type LiveOutput,
  asksForInput,
  formatBytes,
  gitTransfer,
  isTestCommand,
  meterCell,
  newLiveOutput,
  outputRates,
  printedOutput,
  recordOutput,
  silentFor,
  silentLabel,
  lineCount,
  LINE_COUNT_LIT_MS,
  sparkCells,
  type TailRun,
  tailRuns,
  testCounts,
  wirePulse,
  writeSize,
} from "./live-format.ts";
import { classifyGitCommand, parseGitOutcome } from "./git-diagram-format.ts";
import { loadBrailleCanvas } from "./braille-dots.ts";
import { rowWave } from "./wave-format.ts";
import { GIT_DIAGRAM_SETTLE_MS, renderGitDiagram } from "./git-diagram.ts";
import { fadeAmount } from "./colour-fade.ts";

// Each kind of call has its own colour, so rows scan by kind: run things, change things, look at
// things. No verb takes a status colour (success, warning, error): those belong to the glyph.
const VERB_COLOR: Record<CallKind, ThemeColor> = {
  command: "accent",
  edit: "syntaxKeyword",
  file: "mdLink",
  search: "mdLink",
  web: "mdLink",
};

const OUTPUT_COLOR: Record<OutputKind, ThemeColor> = {
  plain: "toolOutput",
  error: "error",
  warning: "warning",
  success: "success",
  location: "mdLink",
};

type ToolResult = { content: { type: string; text?: string }[]; details?: unknown };

type CallRecord = {
  toolName: string;
  args: Record<string, unknown>;
  status: CallStatus;
  durationMs: number | undefined;
  result: ToolResult | undefined;
  expanded: boolean;
  outputPad: number;
  cwd: string;
  invalidate: () => void;
  /** The view pi draws this call with; a change to the call clears its cached lines. */
  view?: CallView;
  /** Wall clock, known only for calls that ran in this pi process. */
  startedAt: number | undefined;
  endedAt: number | undefined;
  settleUntil: number;
  /** What the call has printed so far, kept while it runs. */
  live: LiveOutput;
  /** The prompt count when the call was first drawn: which turn it belongs to. */
  turn: number;
  /** The agent stopped while this call ran: it was cut short, which is not a failure of the call. */
  interrupted: boolean;
  /** When a test run's first failure was seen while it ran; 0 when it was already there. */
  firstFailureAt?: number;
};

/** `expanded` holds the groups (by first call id) that show their single calls. */
type Step = {
  open: string | undefined;
  /** The open panel shows all its lines, not only the first PANEL_ROWS. */
  panelFull: boolean;
  expanded: Set<string>;
};
type LineTarget = { kind: "group"; group: CallGroup } | { kind: "row"; id: string } | { kind: "panel"; id: string };

const HOME = homedir();
const FINISH_BAND_MS = 240;
/** A failed call's "└ why" line rises from dim to the error colour this long after the call was seen to end. */
const FAILURE_RISE_MS = 200;
/** A running command's line count eases from lit to dim over this long, once LINE_COUNT_LIT_MS has passed without output. */
const LINE_COUNT_DIM_MS = 200;
const NAME_COLUMN = 7;
/** Calls of an opened group sit this far right of the group's line. */
const ROW_INDENT = 2;
/** Durations end at the right edge, so they line up from one line to the next. */
const DURATION_COLUMN = 7;
/** Below this width a row closes its gaps and drops reserved cells (agy's samples use the same cut). */
const NARROW_ROW_WIDTH = 56;
/** The least room a command keeps after its verb; the zone gives way first. */
const MIN_REST_COLUMNS = 8;
/** The usual-duration bar is left out of a pane narrower than this: it takes about 30 columns. */
const USUAL_MIN_WIDTH = 90;

const calls = new Map<string, CallRecord>();
/** Call id -> id of the first call of its run, in transcript order. */
const runs = new Map<string, string>();
const steps = new Map<string, Step>();
const liveStarts = new Map<string, number>();
/** Calls whose execution ended in this run; their result may still be on its way to the row. */
const endedCalls = new Set<string>();
let runState: RunState = { leader: undefined };
let stateBeforeMessage: RunState = runState;
let ui: ExtensionContext["ui"] | undefined;
/** The newest transcript call pi started. A confirm prompt that opens while it runs gates it: pi asks in tool_call, after tool_execution_start. */
let lastStartedId: string | undefined;
/** The call whose row shows the approval marker while pi's confirm prompt is open. */
let awaitingId: string | undefined;
/** While pi's confirm prompt is open, its selected option: 0 is Yes, 1 is No. */
let confirmChoice: 0 | 1 | undefined;

/**
 * Pi's Yes/No dialog takes only arrows, j/k and enter. While it is open, y answers Yes and n
 * answers No: n becomes escape, which the dialog reads as No. y becomes enter on Yes; with No
 * selected it moves to Yes first, so one key never confirms the option it does not name.
 */
function answerKeys(data: string): { data: string } | undefined {
  if (confirmChoice === undefined) return undefined;
  if (matchesKey(data, "up") || matchesKey(data, "k")) confirmChoice = 0;
  else if (matchesKey(data, "down") || matchesKey(data, "j")) confirmChoice = 1;
  else if (matchesKey(data, "n")) return { data: "\x1b" };
  else if (matchesKey(data, "y")) {
    const onYes = confirmChoice === 0;
    confirmChoice = 0;
    return { data: onYes ? "\n" : "k" };
  }
  return undefined;
}

/** Bumped on every change that can alter a rendered line; render caches compare against it. */
let version = 0;
let membersVersion = -1;
let membersCache = new Map<string, string[]>();

function membersOf(leader: string): string[] {
  if (membersVersion !== version) {
    membersCache = new Map();
    for (const [id, lead] of runs) {
      const list = membersCache.get(lead);
      if (list) list.push(id);
      else membersCache.set(lead, [id]);
    }
    membersVersion = version;
  }
  return membersCache.get(leader) ?? [leader];
}

/** The step of a view that has never been clicked: nothing open, nothing expanded. Never changed. */
const RESTING_STEP: Readonly<Step> = Object.freeze({ open: undefined, panelFull: false, expanded: new Set<string>() });

function stepOf(leader: string): Step {
  let step = steps.get(leader);
  if (!step) {
    step = { open: undefined, panelFull: false, expanded: new Set() };
    steps.set(leader, step);
  }
  return step;
}

const leaderOf = (id: string): string => runs.get(id) ?? id;

function fold(message: TranscriptMessage, from: RunState): RunState {
  const size = runs.size;
  const next = foldMessage(from, message, runs);
  if (runs.size !== size) version++;
  return next;
}

// Animation: frames on the shared clock while any call runs, settles or recedes. A frame redraws
// only the views that move; every other row keeps its cached lines, so a long transcript costs
// nothing per frame. Pi's invalidate runs the renderers again, so it goes to each run leader once;
// a moving call that is not a leader (drawn alone when expanded) only has its cached lines cleared.
const rowsClock = {};

function isGitDiagramSettling(record: CallRecord, now: number): boolean {
  return (
    record.toolName === "bash" &&
    record.endedAt !== undefined &&
    now - record.endedAt < GIT_DIAGRAM_SETTLE_MS + 2 * FRAME_MS &&
    classifyGitCommand(String(record.args.command ?? "")) !== undefined
  );
}

function tick(now: number): boolean {
  const members = new Set<string>();
  const leaders = new Set<string>();
  const move = (id: string) => {
    members.add(id);
    leaders.add(leaderOf(id));
  };
  for (const [id, record] of calls) {
    const settling = (record.settleUntil > 0 && record.settleUntil + 2 * FRAME_MS > now) || isGitDiagramSettling(record, now);
    // Two turns back too: a prompt sent before the last recede ended moves those rows on to the end.
    const receding = !historyIsStill() && record.turn < promptCount && record.turn >= promptCount - 2 && now - promptAt < RECEDE_MS + 2 * FRAME_MS;
    if (record.status === "running" || settling || receding) move(id);
  }
  for (const [ownerId, children] of nestedCalls) {
    if ([...children.values()].some((child) => child.status === "running")) move(ownerId);
  }
  // A group that has scrolled out of the window in regular mode holds still: its frames are skipped,
  // and it is drawn again when a call in it really changes.
  const away = new Set([...leaders].filter((leader) => scrolledAway(calls.get(leader)?.view?.firstLine())));
  for (const id of members) if (!leaders.has(id) && !away.has(leaderOf(id))) calls.get(id)?.view?.invalidate();
  for (const leader of leaders) if (!away.has(leader)) calls.get(leader)?.invalidate();
  return leaders.size > 0;
}

function animate(): void {
  runFrames(rowsClock, tick);
}

function outputText(result: ToolResult | undefined): string {
  return (result?.content ?? []).map((part) => (part.type === "text" ? part.text ?? "" : `[${part.type}]`)).join("\n");
}

function elapsed(record: CallRecord, now: number): number | undefined {
  if (record.status === "running") return record.startedAt === undefined ? undefined : now - record.startedAt;
  return record.durationMs ?? (record.startedAt !== undefined && record.endedAt !== undefined ? record.endedAt - record.startedAt : undefined);
}

/** Tools whose row drawer has thrown: the warning shows once for each. */
const failedDrawers = new Set<string>();

/** The line an extension's drawer draws for `record` (registerToolRow), or undefined to draw pi-tatui's own. */
function drawnRow(record: CallRecord, width: number, theme: Theme, now: number): string | undefined {
  const draw = toolRowDrawer(record.toolName);
  if (!draw) return undefined;
  try {
    const call = { toolName: record.toolName, args: record.args, status: record.status, durationMs: elapsed(record, now), result: record.result };
    const line = draw(call, width, theme);
    // The row is one line, no wider than the width the drawer was given.
    return line === undefined ? undefined : truncateToWidth(line.split(/\r?\n/)[0], width, "…");
  } catch (error) {
    if (!failedDrawers.has(record.toolName)) {
      failedDrawers.add(record.toolName);
      ui?.notify(`pi-tatui: the row drawer for ${record.toolName} failed (${error instanceof Error ? error.message : String(error)}); its rows use pi-tatui's own.`, "warning");
    }
    return undefined;
  }
}

/** How long a group took: wall time when its calls ran in this process, else the sum of their durations. */
function groupDuration(records: CallRecord[], now: number): number | undefined {
  const starts = records.flatMap((r) => (r.startedAt === undefined ? [] : [r.startedAt]));
  if (starts.length === records.length) {
    const ends = records.map((r) => (r.status === "running" ? now : r.endedAt));
    if (ends.every((end) => end !== undefined)) return Math.max(...(ends as number[])) - Math.min(...starts);
  }
  const durations = records.map((r) => r.durationMs);
  return durations.every((d) => d !== undefined) ? (durations as number[]).reduce((a, b) => a + b, 0) : undefined;
}

function summaryOf(record: CallRecord): string {
  return callColumns(record.toolName, record.args, record.cwd, HOME).summary;
}

/** Lines added and removed by the edits among `records` that have their diff; undefined when none has. */
function editCounts(records: CallRecord[]): DiffCounts | undefined {
  let total: DiffCounts | undefined;
  for (const record of records) {
    const diff = (record.result?.details as { diff?: unknown } | undefined)?.diff;
    if (record.toolName !== "edit" || typeof diff !== "string") continue;
    const counts = diffCounts(diff);
    total = { added: (total?.added ?? 0) + counts.added, removed: (total?.removed ?? 0) + counts.removed };
  }
  return total;
}

/** " +3 −1" after an edit's file name: additions green, removals red, a zero count dim. Empty without a diff. */
function statText(counts: DiffCounts | undefined, theme: Theme): string {
  if (!counts) return "";
  const plus = theme.fg(counts.added ? "toolDiffAdded" : "dim", `+${counts.added}`);
  const minus = theme.fg(counts.removed ? "toolDiffRemoved" : "dim", `−${counts.removed}`);
  return ` ${plus} ${minus}`;
}

const STRIP_CELLS = 12;
const SUMMARY_GAP = " · ";
const NEW_LINE_MS = 200;
/** How long the characters of a running line's changed text take to ease from emphasis into the sweep. */
const TEXT_CHANGE_MS = 280;

/** How many times this call has now failed in its turn, this failure included: a bash call by its command, another by the text its row shows. */
function repeatFailures(record: CallRecord): number {
  // A call restored from the transcript (after a reload or a resume) has no turn of its own: every
  // restored call is first drawn under one prompt count. Only calls seen to run are counted.
  if (record.startedAt === undefined) return 1;
  const wanted = record.toolName === "bash" ? record.args.command : summaryOf(record);
  let count = 0;
  for (const other of calls.values()) {
    const same = other.startedAt !== undefined && other.toolName === record.toolName && other.turn === record.turn && (other.toolName === "bash" ? other.args.command : summaryOf(other)) === wanted;
    if (same && other.status === "failed" && !other.interrupted) count++;
    if (other === record) break;
  }
  return count;
}

/** What a running group's line shows beyond its verb and summary. Empty fields keep the usual text. */
type LiveView = {
  rest?: string;
  /** The newest output line, and when it arrived. */
  tail: string;
  tailAt: number;
  /** The output line the newest one replaced, and when that one arrived: what the tail changes from. */
  previousTail: string;
  previousTailAt: number;
  /** Drawn before the duration, at the right. */
  zone: string;
  /** Drawn on its own line under the action. */
  below: string;
  silent: boolean;
};

const TAIL_GAP = "  │ ";

/** Paints a tail's runs: at rest in `rest`, fading toward the border colour, or easing from emphasis. */
function paintTail(runs: TailRun[], rest: Color, theme: Theme): string {
  const { border } = theme.colors;
  const fg = (run: TailRun) => (run.tone === "out" ? blend(rest, border, run.amount, "srgb") : run.tone === "in" ? blend(rest, emphasisColor(theme), run.amount, "srgb") : rest);
  return runs.map((run) => theme.style(run.text, { fg: fg(run) })).join("");
}

/** A running row's tail cut to `room`: when a new line arrives, only its changed characters fade out and ease in. */
function tailText(view: LiveView, room: number, now: number, theme: Theme): string {
  const runs = tailRuns(truncatePlain(view.previousTail, room), truncatePlain(view.tail, room), now - view.tailAt, view.tailAt - view.previousTailAt);
  return paintTail(runs, theme.colors.dim, theme);
}
const TAIL_MIN_COLUMNS = 12;
const TAIL_SHARE = 0.45;
/** A group of this many calls or fewer shows one stage mark for each call. */
const STAGE_MARK_LIMIT = 6;
const RIBBON_CELLS = 10;
const WIRE_CELLS = 8;
const SPARK_BUCKETS = 10;
const SPARK_BUCKET_MS = 1_000;

/** The line redraws every frame, but the output changes far less often: count once for each snapshot pi sends. */
const testCountCache = new WeakMap<ToolResult, { passed: number; failed: number }>();

function cachedTestCounts(result: ToolResult | undefined): { passed: number; failed: number } {
  if (!result) return { passed: 0, failed: 0 };
  let counts = testCountCache.get(result);
  if (!counts) {
    counts = testCounts(outputText(result));
    testCountCache.set(result, counts);
  }
  return counts;
}

/** The test counts a running call last showed, the counts before them, and when they changed. */
const countsSeen = new WeakMap<CallRecord, { text: string; before: string | undefined; at: number }>();

function countLanding(record: CallRecord, text: string, now: number): { text: string; before: string | undefined; at: number } {
  const seen = countsSeen.get(record);
  if (seen?.text === text) return seen;
  const next = { text, before: seen?.text, at: now };
  countsSeen.set(record, next);
  return next;
}

/** A bash call's usual duration, when it has no timeout and earlier runs of the same command give one. */
function usualOf(call: { toolName: string; args: Record<string, unknown> }): number | undefined {
  if (call.toolName !== "bash" || (typeof call.args.timeout === "number" && call.args.timeout > 0)) return undefined;
  return usualFor(commandLine(String(call.args.command ?? "")));
}

function liveView(kind: CallKind, records: CallRecord[], now: number, theme: Theme): LiveView {
  const view: LiveView = { tail: "", tailAt: 0, previousTail: "", previousTailAt: 0, zone: "", below: "", silent: false };
  const active = records.filter((r) => r.status === "running");
  const zones: string[] = [];

  if (kind === "file" && records.length > 1) {
    // Parallel reads count up on one row: "2/4 files  src/auth.ts +3".
    const names = [...new Set(records.map((r) => summaryOf(r).replace(/:\d+(-\d+)?$/, "")).filter(Boolean))];
    view.rest = `${records.length - active.length}/${records.length} files  ${names[0] ?? ""}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
  }

  const writing = kind === "edit" ? active.find((r) => r.toolName === "write" && typeof r.args.content === "string") : undefined;
  if (writing) {
    const size = writeSize(String(writing.args.content));
    zones.push(theme.fg("dim", `${size.lines} lines · ${formatBytes(size.bytes)}`));
  }

  if (kind === "command" && active.length > 0) {
    const focus = active.reduce((a, b) => ((b.live.lastOutputAt ?? 0) > (a.live.lastOutputAt ?? 0) ? b : a));
    const command = String(focus.args.command ?? "");
    const quiet = Math.min(...active.map((r) => silentFor(r.live, r.startedAt, now)));
    const transfer = gitTransfer(command);
    const counts = isTestCommand(command) ? cachedTestCounts(focus.result) : undefined;
    const counted = counts !== undefined && counts.passed + counts.failed > 0;
    view.silent = quiet > 0;
    view.tail = focus.live.latestLine;
    view.tailAt = focus.live.latestLineAt;
    view.previousTail = focus.live.previousLine;
    view.previousTailAt = focus.live.previousLineAt;
    if (records.length >= 2 && records.length <= STAGE_MARK_LIMIT) {
      // A running call's mark is the glyph its own row shows when the group is opened.
      const mark = (r: CallRecord, place: number) => statusGlyph(r.status === "running" ? "running" : r.status === "failed" ? "failed" : "done", theme, place);
      zones.push(records.map(mark).join(" "));
    }
    if (view.silent) {
      // Silence adds a counter, so the state does not rest on colour or speed alone.
      zones.push(asksForInput(focus.live.latestLine) ? theme.fg("warning", "▲ input?") : theme.fg("dim", silentLabel(quiet, active.some((r) => r.live.lastOutputAt !== undefined))));
    } else if (counted && rowOptions().tests !== "none") {
      const total = counts.passed + counts.failed;
      const cells = Math.min(RIBBON_CELLS, total);
      const red = counts.failed > 0 ? Math.max(1, Math.round((counts.failed / total) * cells)) : 0;
      // The bar repeats what the two counts say, so it is drawn only when asked for.
      const bar =
        rowOptions().tests === "ribbon"
          ? `${theme.fg("success", "▌".repeat(cells - red))}${theme.fg("error", "▌".repeat(red))}${theme.fg("border", "▌".repeat(RIBBON_CELLS - cells))}  `
          : "";
      // A count that changes lands: only its changed digits start bright, as fast as the timer changes colour.
      const parts = [{ text: `✓ ${counts.passed}`, token: "success" as const }, { text: "  " }, { text: `✗ ${counts.failed}`, token: counts.failed ? ("error" as const) : ("dim" as const) }];
      const landing = countLanding(focus, parts.map((part) => part.text).join(""), now);
      zones.push(`${bar}${landedParts(parts, changedSpan(landing.before, landing.text), settleLevel(now - landing.at, TIMER_EASE_MS), theme)}`);
    } else if (transfer && !classifyGitCommand(command)) {
      // A pulse travels the wire toward the remote on a push, and from it otherwise.
      const at = wirePulse(now, WIRE_CELLS);
      const pulse = transfer.action === "push" ? at : WIRE_CELLS - 1 - at;
      const wire = Array.from({ length: WIRE_CELLS }, (_, cell) => (cell === pulse ? theme.bold(theme.fg("accent", "━")) : theme.fg("border", "─"))).join("");
      view.below = `${theme.fg("accent", "●")}${wire}${theme.fg("dim", `○ ${transfer.remote}`)}`;
    } else if (focus.live.lines > 0 && outputStyle() !== "none") {
      const rates = outputRates(focus.live, now, SPARK_BUCKETS, SPARK_BUCKET_MS);
      const full = Math.max(4, ...rates);
      // The line count is lit while it rises and eases to dim once the output has stopped coming.
      const lit = (0.6 * settleLevel(now - (focus.live.lastOutputAt ?? 0) - LINE_COUNT_LIT_MS, LINE_COUNT_DIM_MS)) / SETTLE_STEPS;
      const count = theme.style(lineCount(focus.live.lines), { fg: lit > 0 ? blend(theme.colors.dim, theme.colors.accent, lit, "srgb") : theme.colors.dim });
      // One sign that output is coming is enough by default: the count. The rate sparkline is a setting.
      const spark = `${theme.fg("accent", sparkCells(rates, full))} ${theme.fg("accent", meterCell(rates[rates.length - 1], full))}`;
      const style = outputStyle();
      zones.push(style === "count" ? count : style === "spark" ? spark : `${spark}  ${count}`);
    }
    if (counted || transfer) view.tail = "";
  }
  view.zone = zones.join("  ");
  return view;
}

/** A call that another call made. Pi reports these as events only; they are not in the transcript. */
type NestedCall = { toolName: string; args: Record<string, unknown>; status: CallStatus; startedAt: number; durationMs: number | undefined; depth: number };
/** Nested calls by the transcript call they belong to, then by their own id, in start order. */
const nestedCalls = new Map<string, Map<string, NestedCall>>();

function nestedLine(call: NestedCall, place: number, last: boolean, outputPad: number, cwd: string, width: number, theme: Theme, now: number): string {
  const running = call.status === "running";
  const kind = callKind(call.toolName);
  const command = call.toolName === "bash" ? describeCommand(String(call.args.command ?? "")) : undefined;
  const summary = command?.text ?? callColumns(call.toolName, call.args, cwd, HOME).summary;
  const verb = command?.verb ?? groupText(kind, [summary]).verb;
  const elapsedMs = running ? now - call.startedAt : call.durationMs;
  const duration = running ? formatRunningDuration(elapsedMs) : formatDuration(elapsedMs);
  const indent = " ".repeat(outputPad + WIDE_GLYPH_COLUMNS + 1 + 2 * (call.depth - 1));
  const head = `${indent}${theme.fg("border", last ? "└─" : "├─")} ${statusGlyph(running ? "running" : call.status === "failed" ? "failed" : "done", theme, place)} `;
  const room = Math.max(8, width - visibleWidth(head) - VERB_COLUMN - 1 - DURATION_COLUMN - 2 - outputPad);
  const text = `${verb.padEnd(VERB_COLUMN)} ${truncatePlain(summary, room)}`;
  const left =
    head + (running ? runningText(text, now, theme, false) : `${theme.fg(call.status === "failed" ? "error" : VERB_COLOR[kind], verb.padEnd(VERB_COLUMN))} ${theme.fg("dim", text.slice(VERB_COLUMN + 1))}`);
  const gap = Math.max(2, width - outputPad - visibleWidth(left) - duration.length);
  const timer = running ? runningTimer(duration, elapsedMs, theme, usualOf(call)) : heatText(duration, elapsedMs, theme);
  return truncateToWidth(duration ? `${left}${" ".repeat(gap)}${timer}` : left, width, "…");
}

/** Prompts sent in this pi process, and when the newest one was sent. Each call records the count at its creation. */
let promptCount = 0;
let promptAt = 0;
const RECEDE_MS = 800;

/** How far a finished group has receded: 0 in the current turn, easing to 1 over RECEDE_MS once the next prompt is sent. */
function recedeAmount(records: CallRecord[], now: number): number {
  const behind = promptCount - Math.max(...records.map((r) => r.turn));
  if (behind <= 0 || historyIsStill()) return 0;
  return behind > 1 || landsAtOnce() ? 1 : Math.min(1, (now - promptAt) / RECEDE_MS);
}

/**
 * What pi-tatui knows of the terminal, for /tatui-status: read from the environment and from the codes
 * the theme writes, never asked of the terminal, so nothing waits for a reply.
 */
function terminalStatusLines(theme: Theme | undefined): string[] {
  const accent = theme ? theme.fg("accent", "\0").split("\0")[0] : "";
  const depth = /\x1b\[38;2;/.test(accent) ? "truecolor" : /\x1b\[38;5;/.test(accent) ? "256" : /\x1b\[(?:3|9)[0-7]m/.test(accent) ? "16" : "unknown";
  const settings = settingsObject(settingsText());
  const preset = settings ? (presetOf(settings) ?? "none (settings changed one by one)") : "unknown (the settings file is not a JSON object)";
  return [
    "terminal:",
    `  colour depth  ${depth} (as the theme's accent is written)`,
    `  TERM          ${process.env.TERM || "unset"}`,
    `  TERM_PROGRAM  ${process.env.TERM_PROGRAM || "unset"}`,
    "  braille       assumed: waves, gauges and spinners draw braille cells",
    `  motion        ${currentMotion()}`,
    `  hold          ${holdStatus()}`,
    `  preset        ${preset}`,
  ];
}

/** The frame clock's hold for /tatui-status: running, slowed or held, and why. */
function holdStatus(): string {
  const hold = holdState();
  return hold.state === "running" ? "running" : `${hold.state} (${hold.cause})`;
}

/** One line for /tatui-status: the plugins turned off. */
function pluginStatusLine(): string {
  const off = listPlugins().filter((plugin) => !pluginEnabled(plugin.name));
  return `plugins: ${off.length ? `off: ${off.map((plugin) => plugin.name).join(", ")}` : "all on"}`;
}

/** One line for /tatui-status: what pi-tatui.json holds that its schema does not allow, or that it is fine. */
function settingsStatusLine(): string {
  const file = settingsPath();
  const problems = existsSync(file) ? settingsProblems(readFileSync(file, "utf8")) : [];
  return `settings: ${problems.length ? problems.join("; ") : "ok"}`;
}

/** Redraw the step that holds the transcript call a nested call belongs to. */
function redrawOwner(nestedId: string): void {
  version++;
  calls.get(leaderOf(nestedId.split("/")[0]))?.invalidate();
}

/**
 * The fades of a call that ended less than FADE_MS ago (`settleUntil` is SETTLE_MS after the end):
 * its mark from `glyphFrom`, its timer from `timerFrom`. Undefined once they rest, or when it landed at once.
 */
function settleFades(settleUntil: number, glyphFrom: Color, timerFrom: Color, now: number): { glyph: SettleFade; timer: SettleFade } | undefined {
  const amount = settleUntil > now ? fadeAmount(now - (settleUntil - SETTLE_MS)) : 1;
  return amount < 1 ? { glyph: { from: glyphFrom, amount }, timer: { from: timerFrom, amount } } : undefined;
}

/** One call inside an opened group. */
function rowLine(record: CallRecord, place: number, width: number, theme: Theme, now: number): string {
  const pad = " ".repeat(record.outputPad + ROW_INDENT);
  const columns = callColumns(record.toolName, record.args, record.cwd, HOME);
  const summary = summaryOf(record);
  const failed = record.status === "failed" && !record.interrupted;
  const running = record.status === "running";
  const elapsedMs = elapsed(record, now);
  // A call that has just ended fades its mark and timer from their running colours to their own.
  const fades = settleFades(record.settleUntil, theme.colors.accent, runningTimerColor(elapsedMs, theme, usualOf(record)), now);
  // Calls that run side by side each move in their own way, by their place in the group.
  const glyph = running ? statusGlyph("running", theme, place) : settledGlyph(failed ? "failed" : record.interrupted ? "stopped" : "done", theme, 0, 0, fades?.glyph);
  const name = truncateToWidth(record.toolName.replace(/^lsp_/, "lsp "), NAME_COLUMN - 1, "…", true);
  const location = columns.location ? truncateToWidth(columns.location, 24, "…") : "";
  const stat = running ? "" : statText(editCounts([record]), theme);
  const fixed =
    2 * record.outputPad + ROW_INDENT + 2 + NAME_COLUMN + DURATION_COLUMN + (location ? visibleWidth(location) + 2 : 0) + visibleWidth(stat);
  const summaryWidth = Math.max(8, width - fixed);
  const summaryText = truncatePlain(summary, summaryWidth);
  const fill = " ".repeat(Math.max(0, summaryWidth - visibleWidth(summaryText)));
  const duration = (running ? formatRunningDuration(elapsedMs) : formatDuration(elapsedMs)).padStart(DURATION_COLUMN);
  const line =
    pad +
    glyph +
    " " +
    theme.fg(failed ? "error" : "dim", name) +
    " " +
    (running ? runningText(summaryText, now, theme, false) : summaryText) +
    stat +
    fill +
    (location ? `  ${theme.fg("dim", location)}` : "") +
    (running ? runningTimer(duration, elapsedMs, theme, usualOf(record)) : heatText(duration, elapsedMs, theme, 0, 0, fades?.timer));
  // The finish band: the theme's success band, held for the first FINISH_BAND_MS. Failures and stopped calls get no band.
  if (!finishesQuietly() && !failed && !record.interrupted && record.settleUntil - now > SETTLE_MS - FINISH_BAND_MS) {
    const band = truncateToWidth(line, Math.min(width, visibleWidth(line) + record.outputPad), "", true);
    return theme.bg("toolSuccessBg", band);
  }
  return truncateToWidth(line, width, "…");
}

/** The box body depends on these; the box redraws every animation frame, so the body is cached. */
type DetailInputs = Pick<CallRecord, "args" | "result" | "status"> & { width: number; theme: Theme };
/** A box's body, and the row its output starts at. */
type Detail = { lines: string[]; outputFrom: number };
const detailCache = new WeakMap<CallRecord, { inputs: DetailInputs; detail: Detail }>();

function cachedDetailLines(record: CallRecord, width: number, theme: Theme): Detail {
  const inputs: DetailInputs = { args: record.args, result: record.result, status: record.status, width, theme };
  const hit = detailCache.get(record);
  if (hit && (Object.keys(inputs) as (keyof DetailInputs)[]).every((key) => hit.inputs[key] === inputs[key])) return hit.detail;
  const detail = detailLines(record, width, theme);
  detailCache.set(record, { inputs, detail });
  return detail;
}

const ANSI_STYLE = /\x1b\[[0-9;:]*m/g;

/** The top border's text: it sweeps while the call runs, and an edit's counts land bright when it ends. How the call stands is on the bottom border. */
function boxTitle(record: CallRecord, theme: Theme, now: number): string {
  const base = record.toolName;
  if (record.status === "running") return shimmer(base, now, theme);
  const diff = (record.result?.details as { diff?: unknown } | undefined)?.diff;
  if (record.toolName !== "edit" || typeof diff !== "string") return base;
  const counts = diffCounts(diff);
  const level = record.settleUntil > now ? settleLevel(now - (record.settleUntil - SETTLE_MS), SETTLE_MS) : 0;
  const landed = (token: "toolDiffAdded" | "toolDiffRemoved", text: string) =>
    theme.style(text, { fg: level > 0 ? blend(theme.colors[token], emphasisColor(theme), level / SETTLE_STEPS, "srgb") : theme.colors[token], bold: level >= SETTLE_STEPS / 2 });
  const file = String(record.args.path ?? "").split("/").pop() ?? "";
  return `${theme.fg("border", `${base} · ${file ? `${file} · ` : ""}`)}${landed("toolDiffAdded", `+${counts.added}`)} ${landed("toolDiffRemoved", `−${counts.removed}`)}`;
}

/** The bottom border's text: how the call stands, a test run's counts, how much the command printed, then the box's own note. */
function boxNote(record: CallRecord, note: string, theme: Theme, now: number): string {
  const command = record.toolName === "bash";
  const ran = record.status === "running" ? (record.startedAt === undefined ? undefined : now - record.startedAt) : (record.durationMs ?? (record.endedAt !== undefined && record.startedAt !== undefined ? record.endedAt - record.startedAt : undefined));
  const exitCode = command && record.status === "failed" ? exitCodeOf(outputText(record.result)) : undefined;
  const status = boxStatus(record.status, record.interrupted, command, exitCode, ran);
  // The ending lands bright with the row's finish settle, then rests in its colour.
  const landing = record.settleUntil > now ? settleLevel(now - (record.settleUntil - SETTLE_MS), SETTLE_MS) / SETTLE_STEPS : 0;
  const ink = { running: theme.colors.border, passed: theme.colors.success, failed: theme.colors.error, stopped: theme.colors.dim }[status.kind];
  const head = theme.style(status.text, { fg: landing > 0 ? blend(ink, emphasisColor(theme), landing, "srgb") : ink });
  if (!command) return note ? head + theme.fg("border", " · ") + theme.fg("border", note) : head;
  const counts = isTestCommand(String(record.args.command ?? "")) ? cachedTestCounts(record.result) : undefined;
  // The first failure lands bright once, where it stays. A call restored already failed does not flash.
  if (counts?.failed && record.firstFailureAt === undefined) record.firstFailureAt = record.status === "running" ? now : 0;
  const level = record.firstFailureAt ? settleLevel(now - record.firstFailureAt, SETTLE_MS) : 0;
  const parts = footerParts(counts, record.live.lines, note);
  return head + parts
    .map((part, index) => {
      const gap = index > 0 && part.kind !== "plain" ? "  " : theme.fg("border", " · ");
      if (part.kind === "passed") return gap + theme.fg("success", part.text);
      if (part.kind === "failed") return gap + theme.style(part.text, { fg: blend(theme.colors.error, emphasisColor(theme), level / SETTLE_STEPS, "srgb"), bold: true });
      return gap + theme.fg("border", part.text);
    })
    .join("");
}

/**
 * A call's detail as a box, for the panel under its row and for the /tool-calls overlay. `top` is
 * the first row shown when the reader has scrolled; without it the box follows the output while
 * the call streams and shows the start once it has ended.
 */
function detailBox(record: CallRecord, boxWidth: number, rows: number, full: boolean, top: number | undefined, note: string, theme: Theme, now: number): { lines: string[]; total: number; top: number } {
  const detail = cachedDetailLines(record, Math.max(1, boxWidth - 4), theme);
  const total = detail.lines.length;
  const streaming = record.status === "running";
  const slice = top === undefined ? shownSlice(total, rows, streaming, full) : { top, count: Math.min(rows, total - top) };
  let visible = detail.lines.slice(slice.top, slice.top + slice.count);
  const marks: BoxMarks = { slice: { top: slice.top, total } };
  if (streaming) {
    marks.streamingAt = now;
    if (record.toolName === "bash" && record.live.lines > 0 && total > detail.outputFrom) {
      // The newest line is marked and its changed characters ease in from emphasis; the output above it steps back.
      // The line it replaced is still in view a row up, so nothing fades out.
      // Output that ends in a line break leaves an empty last row: the newest line is the one above it.
      let newest = total - 1;
      while (newest > detail.outputFrom && detail.lines[newest].replace(ANSI_STYLE, "").trim() === "") newest--;
      const tailRow = newest - slice.top;
      const { live } = record;
      visible = visible.map((line, row) => {
        if (row + slice.top < detail.outputFrom) return line;
        const plain = line.replace(ANSI_STYLE, "");
        if (row !== tailRow) return theme.fg("dim", plain);
        return paintTail(tailRuns(live.previousLine, plain, now - live.latestLineAt, live.latestLineAt - live.previousLineAt, false), theme.colors.toolOutput, theme);
      });
      if (tailRow >= 0 && tailRow < visible.length) marks.tailRow = tailRow;
    }
  }
  return { lines: boxLines(boxTitle(record, theme, now), visible, boxNote(record, note, theme, now), boxWidth, theme, marks), total, top: slice.top };
}

const ARG_LABELS: Record<string, string> = { path: "File" };

function detailLines(record: CallRecord, width: number, theme: Theme): Detail {
  const out: string[] = [];
  let outputFrom = 0;
  const add = (text: string, color?: Parameters<Theme["fg"]>[0]) => {
    for (const raw of text.split("\n")) {
      for (const line of wrapTextWithAnsi(raw, width)) out.push(color ? theme.fg(color, line) : line);
    }
  };
  // Code in the language of `path`; plain output when pi knows no grammar for it.
  const addCode = (text: string, path: unknown) => {
    const code = text.replace(/\n$/, "");
    const language = typeof path === "string" ? getLanguageFromPath(path) : undefined;
    if (language) for (const line of highlightCode(code, language)) add(line);
    else add(code, "toolOutput");
  };
  const diff = (record.result?.details as { diff?: unknown } | undefined)?.diff;
  if (record.toolName === "bash") {
    const timeout = typeof record.args.timeout === "number" ? ` · timeout ${record.args.timeout}s` : "";
    add(`Command${timeout}`, "muted");
    for (const line of highlightCode(String(record.args.command ?? ""), "bash")) add(line);
  } else {
    for (const [key, value] of Object.entries(record.args)) {
      // Shown below as highlighted code or as the diff.
      if ((record.toolName === "write" && key === "content") || (record.toolName === "edit" && key === "edits" && typeof diff === "string")) continue;
      add(`${theme.fg("muted", ARG_LABELS[key] ?? key)} ${typeof value === "string" ? value : JSON.stringify(value)}`);
    }
    if (record.toolName === "write" && typeof record.args.content === "string") {
      out.push("");
      add("Content", "muted");
      addCode(record.args.content, record.args.path);
    }
  }
  out.push("");
  if (record.toolName === "edit" && typeof diff === "string") {
    add("Diff", "muted");
    for (const line of diff.split("\n")) {
      add(line, line.startsWith("+") ? "toolDiffAdded" : line.startsWith("-") ? "toolDiffRemoved" : "toolDiffContext");
    }
  } else {
    add(record.status === "running" ? "Output so far" : "Output", "muted");
    outputFrom = out.length;
    // web_explore keeps what it wrote for the reader in details; its content is the model's raw payload.
    const readable = record.result?.details as { terminalTextExpanded?: unknown; terminalText?: unknown } | undefined;
    const forReader = record.toolName === "web_explore" ? (readable?.terminalTextExpanded ?? readable?.terminalText) : undefined;
    const output = typeof forReader === "string" && forReader ? forReader : outputText(record.result);
    // A bash command that prints one file unchanged (`head -n 40 a.ts`) shows it as that file's code.
    const printed = record.toolName === "bash" ? printedFile(String(record.args.command ?? "")) : undefined;
    const codePath = record.toolName === "read" ? record.args.path : printed && getLanguageFromPath(printed) ? printed : undefined;
    if (codePath !== undefined && output && record.status !== "failed") addCode(output, codePath);
    else {
      for (const line of (output || "(no output)").split("\n")) {
        add(outputSpans(line).map((span) => theme.fg(OUTPUT_COLOR[span.kind], span.text)).join(""));
      }
    }
  }
  return { lines: out, outputFrom: outputFrom || out.length };
}

/** What one tool row draws: its step (first call), nothing (later calls), or itself (expanded). */
class CallView implements Component {
  private cacheKey = "";
  private cache: string[] = [];

  /** The first line with something on it, as last drawn: where this view is on the screen. */
  firstLine(): string | undefined {
    return probeLine(this.cache);
  }
  private targets: LineTarget[] = [];
  /** The words the last draw put on its lines, for the word map. */
  private words: WordHint[] = [];
  /** The verb and summary each group last showed while running, by its first call: what a finished line is compared with. */
  private readonly runningText = new Map<string, string>();
  /** The width each group's running text was last cut for: a resize cuts it elsewhere, which is no change. */
  private readonly runningWidth = new Map<string, number>();
  /** When each running group's text last changed, and which of its characters are new. */
  private readonly textChanges = new Map<string, { at: number; changed: boolean[] }>();
  /** When each group, by its first call, was first drawn. */
  private readonly firstDrawn = new Map<string, number>();
  private readonly id: string;
  /** Set again on every renderCall, so a view reused across a theme switch draws the new theme. */
  theme: Theme;

  constructor(id: string, theme: Theme) {
    this.id = id;
    this.theme = theme;
    markComponent(this, () => this.marks());
    tagWords(this, "tool row", () => this.words);
  }

  /**
   * The scrollbar map's marks, on the first line this view drew for each group or call: a failure,
   * else a file edit.
   */
  private marks(): RowMark[] {
    const kindOf = (ids: readonly string[]): MarkKind | undefined => {
      const shown = ids.map((id) => calls.get(id));
      if (shown.some((record) => record?.status === "failed")) return "error";
      if (shown.some((record) => record?.status === "done" && (record.toolName === "edit" || record.toolName === "write"))) return "edit";
      return undefined;
    };
    const seen = new Set<unknown>();
    const marks: RowMark[] = [];
    this.targets.forEach((target, row) => {
      if (target.kind === "panel") return;
      const ids = target.kind === "group" ? target.group.ids : [target.id];
      const key = target.kind === "group" ? target.group : target.id;
      if (seen.has(key)) return;
      seen.add(key);
      // A call of a marked group is marked with it: its "└ why" line below gets no second mark.
      for (const id of ids) seen.add(id);
      const kind = kindOf(ids);
      if (kind) marks.push({ kind, row });
    });
    return marks;
  }

  private shownIds(): { step: boolean; ids: string[] } {
    const record = calls.get(this.id);
    if (!record) return { step: false, ids: [] };
    if (record.expanded) return { step: false, ids: [this.id] };
    const leader = leaderOf(this.id);
    const leaderRecord = calls.get(leader);
    if (leader !== this.id && leaderRecord && !leaderRecord.expanded) return { step: false, ids: [] };
    if (leader !== this.id) return { step: false, ids: [this.id] };
    const ids = membersOf(leader).filter((id) => calls.has(id) && !calls.get(id)?.expanded);
    return { step: true, ids };
  }

  render(fullWidth: number): string[] {
    // The last cell stays blank: pi's full screen draws its scrollbar there.
    const width = fullWidth - 1;
    const hover = hoveredLine(this);
    const key = `${width}:${version}:${hover}`;
    if (key === this.cacheKey) return this.cache;
    const theme = this.theme;
    const now = Date.now();
    const { step: isStep, ids } = this.shownIds();
    const shown = ids.flatMap((id) => {
      const record = calls.get(id);
      return record ? [{ id, record }] : [];
    });
    // Drawing reads the step and never changes it; a step is made only when a click opens something.
    const step = steps.get(this.id) ?? RESTING_STEP;
    const lines: string[] = [];
    const targets: LineTarget[] = [];
    const wordHints: WordHint[] = [];
    const pad = " ".repeat(shown[0]?.record.outputPad ?? 1);

    const panel = (id: string, record: CallRecord) => {
      const indent = record.outputPad + 2;
      const boxWidth = Math.max(4, width - indent - record.outputPad);
      const total = cachedDetailLines(record, Math.max(1, boxWidth - 4), theme).lines.length;
      const note = total > PANEL_ROWS ? panelNote(total, step.panelFull) : "";
      const box = detailBox(record, boxWidth, PANEL_ROWS, step.panelFull, undefined, note, theme, now).lines;
      // The box's title names the tool; its bottom border says how the call ended and how long it ran.
      wordHints.push({ kind: "tool", row: lines.length, text: record.toolName, from: indent, meta: { id } });
      if (record.status !== "running") {
        const ran = record.durationMs ?? (record.endedAt !== undefined && record.startedAt !== undefined ? record.endedAt - record.startedAt : undefined);
        const bottom = lines.length + box.length - 1;
        const code = record.toolName === "bash" ? (record.status === "done" ? 0 : exitCodeOf(outputText(record.result))) : undefined;
        if (code !== undefined && !record.interrupted) wordHints.push({ kind: "exitCode", row: bottom, text: `exit ${code}`, from: indent, meta: { id, code } });
        if (ran !== undefined && formatDuration(ran)) wordHints.push({ kind: "duration", row: bottom, text: formatDuration(ran), from: indent, meta: { id, ms: ran } });
      }
      for (const line of box) {
        lines.push(truncateToWidth(" ".repeat(indent) + line, width));
        targets.push({ kind: "panel", id });
      }
    };

    for (const group of groupCalls(shown.map(({ id, record }) => ({ id, toolName: record.toolName })), groupsCommands())) {
      const members = group.ids.map((id) => ({ id, record: calls.get(id) as CallRecord }));
      const records = members.map((member) => member.record);
      const running = records.some((r) => r.status === "running");
      const failed = records.filter((r) => r.status === "failed" && !r.interrupted).length;
      // Stopped: the user interrupted the agent while a call ran. It is not a failure and gets no band.
      const stopped = !running && failed === 0 && records.some((r) => r.interrupted);
      const only = records.length === 1 ? records[0] : undefined;
      const opened = step.expanded.has(group.ids[0]);

      // A bash call reads as what it does ("commit  fix: x"); a line it cannot read stays a shell line, in bash colours.
      const views = records.map((r) => (r.toolName === "bash" ? describeCommand(String(r.args.command ?? "")) : undefined));
      const summaries = records.map((r, index) => views[index]?.text ?? summaryOf(r));
      const view = only ? views[0] : undefined;
      const words = view ? { verb: view.verb, rest: view.text } : groupText(group.kind, summaries);
      // A call held at pi's confirm prompt has not run yet: its row asks instead of showing progress.
      const awaiting = running && awaitingId !== undefined && group.ids.includes(awaitingId);
      // While a group runs, its line also shows what is known about the work in progress.
      const live = running && !awaiting ? liveView(group.kind, records, now, theme) : undefined;
      // The word is the same in every state: the glyph, the silent mark and "interrupted" say the rest.
      const verb = awaiting ? "Approve?" : words.verb;
      // A command waiting for approval shows exactly what would run, never a summary of it.
      const rest = awaiting && only?.toolName === "bash" ? commandLine(String(only.args.command ?? "")) : (live?.rest ?? words.rest);
      // A finished group of several calls keeps one square for each call, coloured by how long it took.
      const strip = rowOptions().strip && !running && records.length > 1 ? records.slice(-STRIP_CELLS).map((r) => heatText("■", r.durationMs, theme)).join("") : "";
      // A narrow pane (a phone) spends its cells on the command: one-cell gaps, and no reserved cells.
      const narrow = width < NARROW_ROW_WIDTH;
      const sep = narrow ? 1 : 2;
      // A running row keeps one cell for its zone, so the silent mark appears without moving the row.
      let zone = live?.zone || strip || (live && !narrow ? " " : "");
      // A failed call says how many times it has now failed this turn; its exit code is on the └ line below.
      const repeats = failed && only ? repeatFailures(only) : 1;
      const failedNote = failed
        ? `${records.length > 1 ? ` · ${failed} failed` : ""}${repeats > 1 ? ` · x${repeats}` : ""}`
        : stopped
          ? " · interrupted"
          : "";
      const durationMs = groupDuration(records, now);
      const duration = running ? formatRunningDuration(durationMs) : formatDuration(durationMs);
      const stat = running ? "" : statText(editCounts(records), theme);
      // A single running command's timer also shows its timeout, or else the command's usual duration.
      const command = running && only?.toolName === "bash" ? only : undefined;
      const timeoutSeconds = typeof command?.args.timeout === "number" && command.args.timeout > 0 ? command.args.timeout : undefined;
      // The timer turns warning past the command's usual duration; the bar that also shows it is a setting.
      const usualMs = command ? usualOf(command) : undefined;
      const usualBarShown = usualMs !== undefined && showsUsualDuration() && width >= USUAL_MIN_WIDTH;
      const runningTimerText =
        !running || durationMs === undefined
          ? ""
          : timeoutSeconds !== undefined
            ? timeoutTimer(durationMs, timeoutSeconds, theme)
            : usualBarShown
              ? usualTimer(duration || formatDuration(durationMs), durationMs, usualMs, theme)
              : duration
                ? runningTimer(duration, durationMs, theme, usualMs)
                : "";
      // The running timer is right-aligned in a column as wide as it can grow ("60s/60s" for a 60 s timeout), so a
      // second digit or the finish does not move what is left of it.
      const timerColumn = narrow
        ? visibleWidth(running ? runningTimerText : duration)
        : Math.max(timeoutSeconds !== undefined ? visibleWidth(timeoutTimer(timeoutSeconds * 1000, timeoutSeconds, theme)) : DURATION_COLUMN, visibleWidth(runningTimerText));
      const timerShown = running ? " ".repeat(timerColumn - visibleWidth(runningTimerText)) + runningTimerText : "";
      const roomBeforeZone =
        width - 2 * pad.length - WIDE_GLYPH_COLUMNS - 1 - VERB_COLUMN - 1 - visibleWidth(stat) - visibleWidth(failedNote) - timerColumn - sep;
      // The zone goes before the command would fall under its least room; the timer always keeps its place.
      if (zone && roomBeforeZone - visibleWidth(zone) - sep < MIN_REST_COLUMNS) zone = "";
      const room = roomBeforeZone - (zone ? visibleWidth(zone) + sep : 0);
      // The newest output line follows the command. A long command gives up to TAIL_SHARE of the room to it.
      if (live && !rowOptions().tail) live.tail = "";
      const tailWanted = live?.tail ?Math.min(visibleWidth(live.tail) + TAIL_GAP.length, Math.floor(room * TAIL_SHARE)) : 0;
      // One file's row keeps the file name when it is cut: "…/README.md", not "lab/animation-demos/RE…".
      const onePath = only && (group.kind === "file" || group.kind === "edit") && !live?.rest;
      const restText = onePath ? fitPath(rest, Math.max(8, room - tailWanted), visibleWidth) : truncatePlain(rest, Math.max(8, room - tailWanted));
      const tailRoom = room - visibleWidth(restText) - TAIL_GAP.length;
      const tail = live?.tail && tailRoom >= TAIL_MIN_COLUMNS ? truncateToWidth(live.tail, tailRoom, "…") : "";
      // After a long command, its last output line stays on the row as a summary.
      const summaryRoom = room - visibleWidth(restText) - SUMMARY_GAP.length;
      const summary =
        rowOptions().tail && !running && !failed && !stopped && only && (only.durationMs ?? 0) >= LONG_CALL_MS && only.live.latestLine && summaryRoom >= TAIL_MIN_COLUMNS
          ? SUMMARY_GAP + truncateToWidth(only.live.latestLine, summaryRoom, "…")
          : "";
      const verbText = verb.padEnd(VERB_COLUMN);
      const shown = `${verbText} ${restText}`;
      // A finished row is coloured from the theme's syntax tokens by what each part names: file, subject and
      // branch in a summary; command, flag, string and operator in a shell line. A running row keeps the plain shimmer.
      const restSegments: Segment[] = view && !running ? roleSegments(restText, view.spans, theme) : [{ text: restText }];
      const restColored = restSegments.map((s) => (s.fg || s.bold || s.underline ? theme.style(s.text, { fg: s.fg, bold: s.bold, underline: s.underline }) : s.text)).join("");
      const verbColor: ThemeColor = failed ? "error" : stopped ? "dim" : VERB_COLOR[group.kind];
      // A line that has just appeared rises from near the background, so new rows do not pop in.
      if (!this.firstDrawn.has(group.ids[0])) this.firstDrawn.set(group.ids[0], now);
      const firstAt = this.firstDrawn.get(group.ids[0]) ?? now;
      const appear = landsAtOnce() ? 1 : Math.min(1, (now - firstAt) / NEW_LINE_MS);
      // A group that has just finished: the characters that differ from its running line start
      // bright and settle. After a long call the rest of the line rises from dim as well.
      const landed = running ? [] : records.filter((r) => r.settleUntil > now);
      const level = landed.length ? settleLevel(now - Math.max(...landed.map((r) => r.settleUntil - SETTLE_MS)), SETTLE_MS) : 0;
      // Long is judged by the calls that just finished, not the group: a quick call late in a long group lands at once.
      const longCall = landed.some((r) => (r.durationMs ?? (r.endedAt ?? 0) - (r.startedAt ?? r.endedAt ?? 0)) >= LONG_CALL_MS);
      const before = this.runningText.get(group.ids[0]);
      if (running) {
        // A running line whose text changes ("2 commands" to "3 commands") lights only what is new, for TEXT_CHANGE_MS.
        if (before !== undefined && before !== shown && this.runningWidth.get(group.ids[0]) === width) {
          this.textChanges.set(group.ids[0], { at: now, changed: changedSpan(before, shown) });
        }
        this.runningText.set(group.ids[0], shown);
        this.runningWidth.set(group.ids[0], width);
      } else this.textChanges.delete(group.ids[0]);
      const textChange = this.textChanges.get(group.ids[0]);
      const lift = textChange && { changed: textChange.changed, level: settleLevel(now - textChange.at, TEXT_CHANGE_MS) };
      // A finished line lands whole: glyph, verb, summary and duration start bright and ease to their colours.
      // After a long call only what changed starts bright (the verb as one word), and the rest rises from dim.
      const quiet = finishesQuietly();
      const changed = longCall || quiet ? changedCharacters(before ?? shown, shown) : [...shown].map(() => true);
      if (!before?.startsWith(verbText)) changed.fill(true, 0, verb.length);
      // A group from an earlier turn is drawn one step dimmer, so the current turn's work stands out.
      const recede = running || failed > 0 ? 0 : recedeAmount(records, now);
      const landedFor = landed.length ? now - Math.max(...landed.map((r) => r.settleUntil - SETTLE_MS)) : 0;
      // The mark and the timer fade from their running colours: the loader's accent, the timer's ink,
      // which for a command with a timeout is the timeout timer's.
      const ranTimeout = only?.toolName === "bash" && typeof only.args.timeout === "number" && only.args.timeout > 0 ? only.args.timeout : undefined;
      const timerFrom =
        ranTimeout !== undefined && durationMs !== undefined
          ? timeoutTimerColor(durationMs, ranTimeout, theme)
          : runningTimerColor(durationMs, theme, only?.toolName === "bash" ? usualOf(only) : undefined);
      const fades = landed.length ? settleFades(now - landedFor + SETTLE_MS, wavesTheme(theme).colors.accent, timerFrom, now) : undefined;
      // A call that ended well also gets one green pass across its line, left to right, for the full SETTLE_MS.
      const sweep = !quiet && landed.length > 0 && failed === 0 && !stopped ? landedFor / SETTLE_MS : undefined;
      const summaryText = summary ? theme.style(summary, { fg: blend(theme.colors.borderMuted, theme.colors.dim, 1 - level / SETTLE_STEPS, "srgb") }) : "";
      const text = awaiting
        ? `${theme.bold(theme.fg("warning", verbText))} ${theme.fg("text", restText)}`
        : running
        ? (appear < 1
            ? theme.style(shown, { fg: blend(theme.colors.borderMuted, theme.colors.dim, appear, "srgb") })
            : runningText(shown, Math.max(0, now - (firstAt + NEW_LINE_MS)), theme, live?.silent ?? false, lift)) +
          (tail && live ? theme.fg("border", TAIL_GAP) + tailText(live, tailRoom, now, theme) : "")
        : level > 0 || sweep !== undefined
          ? settleText(
              [{ text: verbText, fg: theme.colors[verbColor], bold: true }, { text: " " }, ...restSegments],
              changed,
              level,
              longCall,
              theme,
              sweep,
              landedFor,
            ) +
            summaryText +
            stat
          : recede > 0
            ? `${theme.style(verbText, { fg: recededColor(theme.colors[verbColor], recede, theme), bold: recede < 0.5 })} ${restSegments.map((s) => theme.style(s.text, { fg: recededColor(s.fg ?? theme.colors.text, recede, theme), underline: s.underline })).join("")}${summaryText}${stat}`
            : `${theme.bold(theme.fg(verbColor, verbText))} ${restColored}${summaryText}${stat}`;
      const gitSpec = only?.toolName === "bash" && !awaiting ? classifyGitCommand(String(only.args.command ?? "")) : undefined;
      const state = running ? "running" : failed > 0 ? "failed" : stopped ? "stopped" : "done";
      // ✗ and the red └ line mark a failure; ▌ at the left edge belongs to prompts alone.
      const glyph = awaiting
        ? " ".repeat(WIDE_GLYPH_COLUMNS - 1) + theme.style("▲", { fg: blend(theme.colors.border, theme.colors.warning, 0.45 + 0.55 * ((Math.sin((now / 1_800) * 2 * Math.PI) + 1) / 2), "srgb") })
        : state === "running" && loaderStyle() === "matrix"
          ? // A call that prints nothing moves at a quarter of the speed, as the wave does: slow motion reads as waiting.
            loaderText(packedLoader(toolLoader(group.kind, view?.verb, gitSpec?.op), group.ids[0]), wavesTheme(theme), { now, key: group.ids[0], slow: live?.silent ? 4 : 1 })[0]
          : wideStatusGlyph(state, theme, live?.silent, 0, recede, rowWave(group.kind, view?.verb, gitSpec?.op), fades?.glyph);
      const left = `${pad}${glyph} ${text}${theme.fg(stopped ? "dim" : "error", failedNote)}`;
      // At the right edge: the live zone or the call strip, then the duration, which keeps the last columns.
      const answer = `${theme.fg("accent", "y")} ${theme.fg("dim", "allow")}  ${theme.fg("accent", "n")} ${theme.fg("dim", "deny")}`;
      const filled = awaiting ? answer : [zone, running ? timerShown : duration ? heatText(duration, durationMs, theme, 0, recede, fades?.timer) : ""].filter(Boolean).join(" ".repeat(sep));
      // Reserved cells with nothing in them yet are not drawn: the line ends after its text.
      const right = /\S/.test(filled) ? filled : "";
      const leftWidth = visibleWidth(left);
      const rightWidth = visibleWidth(right);
      const gap = Math.max(sep, width - pad.length - leftWidth - rightWidth);
      const line = right ? `${left}${" ".repeat(gap)}${right}` : left;
      // The layout knows the line's width, so a line that fits skips the character-by-character truncation.
      const fits = (right ? leftWidth + gap + rightWidth : leftWidth) <= width;
      // The finish band: the theme's success band, held for the first FINISH_BAND_MS. Failures and stopped calls get no band.
      const justLanded = !quiet && failed === 0 && !stopped && landed.some((r) => r.settleUntil - now > SETTLE_MS - FINISH_BAND_MS);
      // A call that shows alone takes the row its tool's extension draws, unless it waits for approval.
      const drawn = only && !awaiting ? drawnRow(only, width, theme, now) : undefined;
      if (!drawn) {
        // The verb names the tool; one call's summary is its command or its file; the duration ends the row.
        const at = lines.length;
        // A call held at pi's confirm prompt says "Approve?": no tool's name.
        if (!awaiting) wordHints.push({ kind: "tool", row: at, text: verb.trim(), from: pad.length, meta: { id: group.ids[0], tool: records[0].toolName } });
        const restKind = only?.toolName === "bash" ? "command" : onePath ? "path" : undefined;
        const restWord = restText.replace(/^…\/?|…$/g, "").trim();
        if (only && restKind && restWord) {
          const full = restKind === "command" ? String(only.args.command ?? "") : String(only.args.path ?? only.args.file_path ?? "");
          wordHints.push({ kind: restKind, row: at, text: restWord, from: pad.length + verb.length, meta: { id: group.ids[0], [restKind]: full } });
        }
        if (!running && duration && right) wordHints.push({ kind: "duration", row: at, text: duration, from: leftWidth, meta: { id: group.ids[0], ms: durationMs ?? 0 } });
      }
      lines.push(
        drawn ??
          (justLanded
            ? theme.bg("toolSuccessBg", truncateToWidth(`${line} `, width, ""))
            : fits
              ? line
              : truncateToWidth(line, width, "…")),
      );
      targets.push({ kind: "group", group });
      if (gitSpec && only) {
        const gitOutcome = running ? undefined : parseGitOutcome(gitSpec, outputText(only.result), failed > 0, stopped);
        const gitSettleMs = running ? 0 : only.endedAt !== undefined ? Math.max(0, now - only.endedAt) : GIT_DIAGRAM_SETTLE_MS + 100;
        for (const diagLine of renderGitDiagram(gitSpec, gitOutcome, running, now, gitSettleMs, width, theme)) {
          lines.push(diagLine);
          targets.push({ kind: "group", group });
        }
      } else if (live?.below) {
        lines.push(truncateToWidth(`${pad}${" ".repeat(WIDE_GLYPH_COLUMNS + 1)}${theme.fg("border", "└ ")}${live.below}`, width, "…"));
        targets.push({ kind: "group", group });
      }

      for (const { id, record } of members) {
        // Calls this call made itself sit under it on a rail, two cells in for each level.
        const children = [...(nestedCalls.get(id)?.values() ?? [])];
        children.forEach((child, index) => {
          lines.push(nestedLine(child, index, index === children.length - 1, record.outputPad, record.cwd, width, theme, now));
          targets.push({ kind: "row", id });
        });
        if (opened) {
          lines.push(rowLine(record, group.ids.indexOf(id), width, theme, now));
          targets.push({ kind: "row", id });
        }
        if (record.status === "failed" && !record.interrupted && step.open !== id) {
          const why = errorSummary(record.toolName, outputText(record.result));
          const which = records.length > 1 && !opened ? `${truncateToWidth(summaryOf(record), 30, "…")} · ` : "";
          if (why) {
            const rise = record.endedAt === undefined ? 1 : 1 - settleLevel(now - record.endedAt, FAILURE_RISE_MS) / SETTLE_STEPS;
            const whyText = `└ ${which}${why}`;
            const painted = rise >= 1 ? theme.fg("error", whyText) : theme.style(whyText, { fg: blend(theme.colors.dim, theme.colors.error, rise, "srgb") });
            const exit = /^exit (\d+)/.exec(why);
            if (exit) wordHints.push({ kind: "exitCode", row: lines.length, text: exit[0], meta: { id, code: Number(exit[1]) } });
            lines.push(truncateToWidth(`${pad}${" ".repeat(WIDE_GLYPH_COLUMNS + 1)}${opened ? " ".repeat(ROW_INDENT + NAME_COLUMN + 1) : ""}${painted}`, width));
            targets.push({ kind: "row", id });
          }
        }
        // While pi asks to approve this call, its prompt shows the whole command: the panel would repeat it.
        if (step.open === id && id !== awaitingId) panel(id, record);
      }
    }
    if (hover !== undefined && targets[hover] && targets[hover].kind !== "panel") {
      lines[hover] = withRowBackground(lines[hover], "selectedBg", theme);
    }
    this.cacheKey = key;
    this.cache = expandTabs(lines);
    this.targets = targets;
    this.words = wordHints;
    return this.cache;
  }

  handleMouse(event: TuiMouseEvent) {
    const target = this.targets[event.y];
    if (event.type === "move") {
      const clickable = target !== undefined && target.kind !== "panel";
      hoverLine(this, clickable ? event.y : undefined, () => calls.get(this.id)?.invalidate());
      return undefined;
    }
    if (!target) return undefined;
    const step = stepOf(this.id);
    // The wheel is never taken: it always scrolls the transcript.
    if (event.type !== "click" || event.button !== "left") return undefined;
    const toggle = (id: string) => {
      step.open = step.open === id ? undefined : id;
      step.panelFull = false;
    };
    if (target.kind === "panel") step.panelFull = !step.panelFull;
    else if (target.kind === "row") toggle(target.id);
    else if (target.kind === "group") {
      const { ids } = target.group;
      if (ids.length === 1) toggle(ids[0]);
      else if (step.expanded.delete(ids[0])) {
        if (step.open !== undefined && ids.includes(step.open)) step.open = undefined;
      } else step.expanded.add(ids[0]);
    }
    version++;
    calls.get(this.id)?.invalidate();
    return { handled: true };
  }

  invalidate(): void {
    this.cacheKey = "";
  }
}

class Empty implements Component {
  render(): string[] {
    return [];
  }
  invalidate(): void {}
}

/** Pi's own output renderer for an expanded row, indented the way the default shell would. */
class Indented implements Component {
  readonly inner: Component;
  private readonly pad: number;

  constructor(inner: Component, pad: number) {
    this.inner = inner;
    this.pad = pad;
  }
  render(width: number): string[] {
    const space = " ".repeat(this.pad);
    return this.inner.render(Math.max(1, width - 2 * this.pad)).map((line) => space + line);
  }
  invalidate(): void {
    this.inner.invalidate();
  }
}

/** The frame owners of detail overlays still open; shutdown stops them. */
const openOverlays = new Set<object>();

/** The keyboard path to a call's detail: a scrollable box over the transcript. */
function openDetail(id: string): void {
  const record = calls.get(id);
  if (!record || !ui) return;
  void ui.custom<void>(
    (tui, theme, keybindings, done) => {
      let top = 0;
      let bodyHeight = 1;
      let total = 0;
      // While the call streams the box follows its output, until the reader scrolls away from the end.
      let following = record.status === "running";
      const scroll = (lines: number) => {
        top = Math.max(0, Math.min(top + lines, total - bodyHeight));
        following = record.status === "running" && top >= total - bodyHeight;
        tui.requestRender();
      };
      // The overlay is outside the transcript, so the rows' frames do not redraw it: it has its own.
      const live = {};
      openOverlays.add(live);
      const close = () => {
        stopFrames(live);
        openOverlays.delete(live);
      };
      runFrames(live, (now) => {
        const moving = record.status === "running" || record.settleUntil + 2 * FRAME_MS > now;
        if (moving) tui.requestRender();
        return moving;
      });
      const rows = rowTheme(theme);
      return {
        render(width: number): string[] {
          total = cachedDetailLines(record, Math.max(1, width - 4), rows).lines.length;
          bodyHeight = Math.max(3, Math.min(total, Math.floor(tui.terminal.rows * 0.8) - 2));
          top = following ? Math.max(0, total - bodyHeight) : Math.max(0, Math.min(top, total - bodyHeight));
          const range = total > bodyHeight ? ` · ${top + 1}-${Math.min(total, top + bodyHeight)} of ${total}` : "";
          return expandTabs(detailBox(record, width, bodyHeight, false, top, `↑↓ scroll · esc close${range}`, rows, Date.now()).lines);
        },
        handleInput(data: string) {
          if (keybindings.matches(data, "tui.select.cancel") || keybindings.matches(data, "tui.select.confirm") || data === "q") {
            close();
            done(undefined);
          } else if (keybindings.matches(data, "tui.select.up")) scroll(-1);
          else if (keybindings.matches(data, "tui.select.down")) scroll(1);
          else if (keybindings.matches(data, "tui.select.pageUp")) scroll(-bodyHeight);
          else if (keybindings.matches(data, "tui.select.pageDown")) scroll(bodyHeight);
        },
        handleMouse(event: TuiMouseEvent) {
          if (event.type === "wheel" && event.wheelDelta) {
            scroll(event.wheelDelta);
            return { handled: true };
          }
          return undefined;
        },
        invalidate() {},
      };
    },
    { overlay: true, overlayOptions: { width: "90%", maxHeight: "85%", anchor: "center" } },
  );
}

function rebuild(ctx: ExtensionContext): void {
  ui = ctx.ui;
  runs.clear();
  steps.clear();
  runState = { leader: undefined };
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type === "message") runState = foldMessage(runState, entry.message as TranscriptMessage, runs);
  }
  stateBeforeMessage = runState;
  // Calls of another session or branch are not drawn here: drop them, so they neither pile up
  // nor keep the animation timer alive.
  for (const [id, record] of calls) if (!runs.has(id) && record.status !== "running") calls.delete(id);
  for (const id of liveStarts.keys()) if (!calls.has(id)) liveStarts.delete(id);
  version++;
  for (const record of calls.values()) record.invalidate();
}

/** The tui version pi-tatui's package asks for; tui itself does not say which it is. */
function tuiVersion(): string {
  try {
    const path = decodeURIComponent(new URL("../package.json", import.meta.url).pathname);
    // tui is optional: pi-tatui draws by hand without it.
    type Manifest = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
    const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
    return manifest.optionalDependencies?.tui ?? manifest.dependencies?.tui ?? "(not listed)";
  } catch {
    return "(version unknown)";
  }
}

export default function (pi: ExtensionAPI) {
  // Waves draw through tui's braille canvas once it loads; until then, and if it cannot, by hand.
  void loadBrailleCanvas();
  registerSubagentTree(pi);
  registerPlanSteps(pi);
  registerThinkingLine(pi);
  registerCodePanel(pi);
  registerPhaseLine(pi);
  registerTitleState(pi);
  registerSettingsPicker(pi);
  registerSetupWizard(pi);
  registerWorkflowSummary(pi);
  registerChatAnimations(pi);
  registerToasts(pi);
  registerScrollbarMap(pi);
  registerWordMap(pi);
  registerWordInspector(pi);
  registerChatAnimationTool(pi);
  registerSessionDashboard(pi);
  pi.on("session_start", (_event, ctx) => rebuild(ctx));
  pi.on("session_tree", (_event, ctx) => rebuild(ctx));
  let stopWatchingPointer: (() => void) | undefined;
  let stopWatchingKeys: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    // A patch of pi's internals that fell back says so once, in this session's notices.
    reportPatchesTo(ctx.hasUI ? (message) => ctx.ui.notify(message, "warning") : undefined);
    stopWatchingPointer?.();
    stopWatchingPointer = ctx.hasUI ? watchPointer(ctx.ui) : undefined;
    stopWatchingKeys?.();
    stopWatchingKeys = ctx.hasUI ? ctx.ui.onTerminalInput(answerKeys) : undefined;
    nestedCalls.clear();
    lastStartedId = undefined;
    awaitingId = undefined;
    confirmChoice = undefined;
    // The colour settings are read at each session start, so `/reload` applies an edit to the file.
    if (ctx.hasUI && ctx.ui.theme) {
      const problems = [...loadColorSettings(Object.keys(ctx.ui.theme.colors)), ...loadTimerSettings(), ...loadTreeSettings(), ...loadRowSettings(), ...loadPlanSettings(), ...loadPhaseSettings(), ...loadMotionSettings(), ...loadLoaderSettings()];
      loadDurationHistory();
      // Each load call reports what it could not read; the schema adds the problems none of them named.
      const keyOf = (problem: string) => /"([^"]+)"/.exec(problem)?.[1].replace(/^colors\./, "");
      const named = new Set(problems.map(keyOf));
      problems.push(...settingsProblems(settingsFileText() ?? "{}").filter((problem) => !named.has(keyOf(problem))));
      if (problems.length) ctx.ui.notify(`${settingsPath()}: ${problems.join("; ")}`, "warning");
    }
  });
  pi.on("session_shutdown", () => {
    reportPatchesTo(undefined);
    stopWatchingPointer?.();
    stopWatchingKeys?.();
    stopFrames(rowsClock);
    for (const overlay of openOverlays) stopFrames(overlay);
    openOverlays.clear();
  });
  pi.on("before_agent_start", () => {
    // A new prompt: the earlier turn's rows ease one step dimmer, once.
    promptCount++;
    promptAt = Date.now();
    animate();
  });
  pi.on("message_start", (event) => {
    const message = event.message as TranscriptMessage;
    if (message.role === "assistant") stateBeforeMessage = runState;
    else runState = fold(message, runState);
  });
  pi.on("message_update", (event) => {
    runState = fold(event.message as TranscriptMessage, stateBeforeMessage);
  });
  pi.on("message_end", (event) => {
    const message = event.message as TranscriptMessage;
    if (message.role === "assistant") runState = fold(message, stateBeforeMessage);
  });
  pi.on("agent_end", () => {
    // No tool runs once the agent has stopped. A call still marked running was interrupted before
    // its result came; left as it is, it would shimmer and keep the timer alive for good.
    const now = Date.now();
    for (const [id, record] of calls) {
      // A call that ended gets its result from pi; only one that never ended is settled here.
      if (record.status !== "running" || endedCalls.has(id)) continue;
      record.status = "failed";
      record.interrupted = true;
      record.endedAt ??= now;
      record.settleUntil = landsAtOnce() ? 0 : now + SETTLE_MS;
      animate();
      version++;
      calls.get(leaderOf(id))?.invalidate();
    }
    for (const [ownerId, children] of nestedCalls) {
      let changed = false;
      for (const child of children.values()) {
        if (child.status !== "running") continue;
        child.status = "failed";
        child.durationMs ??= now - child.startedAt;
        changed = true;
      }
      if (changed) {
        version++;
        calls.get(leaderOf(ownerId))?.invalidate();
      }
    }
    endedCalls.clear();
  });
  pi.on("ui_prompt_start", (event) => {
    if ((event as { kind?: string }).kind !== "confirm") return;
    confirmChoice = 0;
    const record = lastStartedId === undefined ? undefined : calls.get(lastStartedId);
    if (record?.status !== "running") return;
    awaitingId = lastStartedId;
    version++;
    calls.get(leaderOf(lastStartedId!))?.invalidate();
  });
  pi.on("ui_prompt_end", () => {
    confirmChoice = undefined;
    if (awaitingId === undefined) return;
    const leader = leaderOf(awaitingId);
    awaitingId = undefined;
    version++;
    calls.get(leader)?.invalidate();
  });
  pi.on("tool_execution_end", (event) => {
    const parent = (event as { parentToolCallId?: string }).parentToolCallId;
    const nested = parent ? nestedCalls.get(event.toolCallId.split("/")[0])?.get(event.toolCallId) : undefined;
    if (nested) {
      nested.status = event.isError ? "failed" : "done";
      nested.durationMs = event.durationMs ?? Date.now() - nested.startedAt;
      redrawOwner(event.toolCallId);
      return;
    }
    endedCalls.add(event.toolCallId);
  });
  pi.on("tool_execution_start", (event) => {
    if ((event as { parentToolCallId?: string }).parentToolCallId) {
      // Pi names a nested call "<parent id>/<n>", at any depth; the first part is the transcript call.
      const parts = event.toolCallId.split("/");
      const siblings = nestedCalls.get(parts[0]) ?? new Map<string, NestedCall>();
      nestedCalls.set(parts[0], siblings);
      siblings.set(event.toolCallId, {
        toolName: event.toolName,
        args: cleanValue((event.args ?? {}) as Record<string, unknown>),
        status: "running",
        startedAt: Date.now(),
        durationMs: undefined,
        depth: parts.length - 1,
      });
      redrawOwner(event.toolCallId);
      animate();
      return;
    }
    endedCalls.delete(event.toolCallId);
    lastStartedId = event.toolCallId;
    liveStarts.set(event.toolCallId, Date.now());
    const record = calls.get(event.toolCallId);
    if (record) record.startedAt = liveStarts.get(event.toolCallId);
    animate();
  });

  pi.registerCommand("tatui-status", {
    description: "List pi-tatui's patches of pi's internals (held, fell back or off), whether tui loaded, and what it knows of the terminal",
    handler: async (_args, ctx) => {
      const tui = (await loadTui()) ? "loaded" : "did not load; waves and sweeps draw by hand";
      ctx.ui.notify([...patchStatusLines(`tui ${tuiVersion()}: ${tui}`), ...terminalStatusLines(ctx.ui.theme), settingsStatusLine(), themeStatusLine(), pluginStatusLine(), toastStatusLine(), ...scrollbarMapStatusLines()].join("\n"), "info");
    },
  });
  pi.registerCommand("tool-calls", {
    description: "Pick a recent tool call and open its full input and output",
    handler: async (_args, ctx) => {
      ui = ctx.ui;
      const recent = [...calls.entries()].reverse().slice(0, 50);
      if (recent.length === 0) {
        ctx.ui.notify("No tool calls in this session yet.", "info");
        return;
      }
      const labels = recent.map(([, record], index) => {
        const { summary } = callColumns(record.toolName, record.args, record.cwd, HOME);
        return `${index + 1}. ${record.toolName}  ${summary.slice(0, 70)}  · ${record.status} ${formatDuration(record.durationMs)}`;
      });
      const choice = await ctx.ui.select("Tool calls, newest first", labels);
      const index = choice === undefined ? -1 : labels.indexOf(choice);
      if (index >= 0) openDetail(recent[index][0]);
    },
  });

  const compactRows = pluginEnabled("compactRows");
  pi.registerToolRenderer((toolName, next) => {
    const inner = next();
    if (!compactRows || !COMPACT_TOOLS.has(toolName)) return inner;
    return {
      renderShell: "self",
      renderCall(args, theme, context) {
        const id = context.toolCallId;
        let record = calls.get(id);
        if (!record) {
          record = {
            toolName,
            args: {},
            status: "running",
            durationMs: undefined,
            result: undefined,
            expanded: false,
            outputPad: 1,
            cwd: "",
            invalidate: () => {},
            startedAt: liveStarts.get(id),
            endedAt: undefined,
            settleUntil: 0,
            live: newLiveOutput(),
            turn: promptCount,
            interrupted: false,
          };
          calls.set(id, record);
        }
        record.args = cleanValue((args ?? {}) as Record<string, unknown>);
        // A row opened or closed on its own leaves or joins its group, so every view may change.
        if (record.expanded !== context.expanded) version++;
        record.expanded = context.expanded;
        record.outputPad = context.outputPad;
        record.cwd = context.cwd;
        record.invalidate = context.invalidate;
        if (record.status === "running") animate();
        // Only this call's view and its run leader's can show what changed; every other row keeps its cache.
        const leader = leaderOf(id);
        if (leader !== id) calls.get(leader)?.invalidate();
        const last = context.lastComponent;
        const view = last instanceof CallView ? last : new CallView(id, rowTheme(theme));
        view.theme = rowTheme(theme);
        view.invalidate();
        record.view = view;
        return view;
      },
      renderResult(result, options, theme, context) {
        const id = context.toolCallId;
        const record = calls.get(id);
        if (record) {
          const status: CallStatus = options.isPartial ? "running" : context.isError ? "failed" : "done";
          if (record.status === "running" && status !== "running" && liveStarts.has(id) && record.endedAt === undefined) {
            record.endedAt = Date.now();
            // Reduced or no motion: no landing band or sweep; the row is drawn finished at once.
            record.settleUntil = landsAtOnce() ? 0 : record.endedAt + SETTLE_MS;
            animate();
            // A command that ended well adds its duration to the history its usual duration comes from.
            if (toolName === "bash" && status === "done") {
              recordRun(commandLine(String(record.args.command ?? "")), context.durationMs ?? record.endedAt - (record.startedAt ?? record.endedAt));
            }
          }
          record.result = cleanValue(result as ToolResult);
          if (toolName === "bash") {
            const truncation = (result.details as { truncation?: { totalLines?: number } } | undefined)?.truncation;
            // The raw text: a carriage return says which part of a progress line still shows.
            const text = outputText(result as ToolResult);
            recordOutput(record.live, options.isPartial ? text : printedOutput(text), truncation?.totalLines, Date.now());
          }
          // A new status can change rows in other runs (a failure counts toward a later call's "· x2").
          if (record.status !== status) version++;
          record.status = status;
          record.durationMs = context.durationMs;
          record.view?.invalidate();
          const leader = leaderOf(id);
          if (leader !== id) calls.get(leader)?.invalidate();
        }
        if (!options.expanded) return new Empty();
        const last = context.lastComponent instanceof Indented ? context.lastComponent.inner : undefined;
        const component = inner?.renderResult?.(result, options, theme, { ...context, lastComponent: last });
        if (component) return new Indented(component, context.outputPad);
        const text = outputText(cleanValue(result as ToolResult));
        return new Indented(
          { render: (w) => text.split("\n").flatMap((l) => wrapTextWithAnsi(theme.fg("toolOutput", l), w)), invalidate() {} },
          context.outputPad,
        );
      },
    };
  });
}
