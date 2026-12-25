// The `subagents` tool of pi-durable-subagents, drawn as a tree: one row per agent under the
// run's call line. Click an agent to open its task and output in a panel under it (one panel
// per run); click the call line to fold the tree. Other actions (status, send, stop) keep the
// package's own text.
//
// A run's result holds only the workflow id, so the rows come from the package's CLI,
// `pi-durable-subagents status <wid> --json`, polled while the workflow can still change.
import { execFile } from "node:child_process";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Color, Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { countWorkingAgents } from "./agent-activity.ts";
import { cleanValue } from "./control-codes.ts";
import { pluginEnabled } from "./plugins.ts";
import { settingsText } from "./themes.ts";
import { toastFinished, toastQuestion, toastWorkflowEnded } from "./toasts.ts";
import {
  blend,
  PANEL_ROWS,
  boxLines,
  emphasisColor,
  landingText,
  heatText,
  hoverLine,
  hoveredLine,
  withRowBackground,
  panelNote,
  statusGlyph,
  sweepText,
  type StatusState,
  rowTheme,
  truncatePlain,
  expandTabs,
  waveCellsText,
} from "./drawing.ts";
import { SETTLE_STEPS, changedCharacters, formatDuration, settleLevel } from "./format.ts";
import { FRAME_MS, loopMs, probeLine, runFrames, scrolledAway, stopFrames } from "./frame-clock.ts";
import { breathingGlyphs, roleWave, waveOffset } from "./breathing-waves.ts";
import { flatWave, waveGlyphs, waveIsQuiet } from "./wave-format.ts";
import { LOADER_CELLS, type LoaderSize, agentLoader, loaderPack, loaderStyle, loaderText, packedLoader } from "./matrix-loaders.ts";
import {
  BEAT_ENDS_MS,
  COUNTED_STATES,
  DEFAULT_TREE_SETTINGS,
  TIDE_CELLS,
  beatCell,
  beatLevel,
  beatTide,
  finishedSummary,
  parseTreeSettings,
  stateCounts,
  type TreeSettings,
  currentAction,
  isExplicitKey,
  narrowAction,
  observeAgent,
  queuedText,
  sessionPath,
  treeRows,
  type AgentPulse,
  callCount,
  changedCells,
  agentState,
  isLive,
  latestCalls,
  shortModel,
  taskOf,
  treeSummary,
  unnamedWorkflow,
  type AgentCall,
  type AgentState,
  type Workflow,
} from "./subagent-format.ts";
import { FINISH_ENTRY, finishLine, finishRecord, type FinishRecord } from "./subagent-finish.ts";
import { BOARD_LINES, boardLines, type BoardItem } from "./subagent-board.ts";
import { markComponent } from "./scrollbar-map.ts";
import { tagWords } from "./word-tags.ts";
import type { WordHint } from "./word-tags-format.ts";
import { TREE_NARROW_WIDTH, agentRowWords, boardWords, finishWords, panelTitleWords } from "./word-hints.ts";

const TOOL = "subagents";
const ACTIVITY_CHANNEL = "durable-subagents:activity";
/** Frames between two status polls of a live workflow: 2s. */
const POLL_FRAMES = 50;
const AGENT_COLUMN = 10;
const NOTE_COLUMN = 10;
/** Durations end at the right edge, so they line up from one line to the next. */
const DURATION_COLUMN = 8;

type Tracked = { workflow: Workflow | undefined; failed: boolean; fetching: boolean; sample?: true };

type TreeRecord = {
  args: Record<string, unknown>;
  wid: string | undefined;
  status: "running" | "done" | "failed";
  expanded: boolean;
  outputPad: number;
  invalidate: () => void;
  /** The view that draws this run, once pi has asked for it. */
  view?: TreeView;
  /**
   * How often this run's tree has been asked to draw again. A frame moves only the trees it
   * redraws, so a finished tree, or one out of the window, keeps its cached lines while another animates.
   */
  drawn: number;
  /** The package's own call line and result, drawn inside this row. */
  callText: Component | undefined;
  result: Component | undefined;
  open: string | undefined;
  /** The open panel shows all its lines, not only the first PANEL_ROWS. */
  panelFull: boolean;
  folded: boolean;
  /** The finished agents are listed one to a row, after a click on the row they shared. */
  finishedOpen: boolean;
};

type LineTarget = { kind: "header" } | { kind: "row"; key: string } | { kind: "finished" } | { kind: "panel" } | { kind: "text" };

const records = new Map<string, TreeRecord>();
const workflows = new Map<string, Tracked>();
let version = 0;
let frame = 0;
let refreshAll = false;
/** False between a session's shutdown and the next start: nothing draws then. */
let active = true;

let cli: string | undefined | null = null;
function cliPath(): string | undefined {
  if (cli === null) {
    const root = `${process.env.PI_CODING_AGENT_DIR ?? `${homedir()}/.pi/agent`}/npm/node_modules/pi-durable-subagents`;
    try {
      const bin = JSON.parse(readFileSync(`${root}/package.json`, "utf8")).bin?.["pi-durable-subagents"];
      cli = typeof bin === "string" ? `${root}/${bin}` : undefined;
    } catch {
      cli = undefined;
    }
  }
  return cli;
}

/**
 * Draw the trees of these workflows again. A tree that has scrolled out of the window in regular
 * mode is skipped unless `changed` says its agents' states changed: its timers and motion wait.
 */
function redraw(wids: Set<string>, changed = false): void {
  for (const record of records.values()) {
    if (record.wid === undefined || !wids.has(record.wid)) continue;
    if (!changed && scrolledAway(record.view?.firstLine())) continue;
    record.drawn++;
    record.invalidate();
  }
}

/** What a tree shows that is worth a redraw of a tree out of the window: each agent's state, and whether the run is over. */
function stateKey(workflow: Workflow | undefined): string {
  if (!workflow) return "";
  return `${isLive(workflow)}:${latestCalls(workflow.calls).map((call) => `${call.key}=${agentState(call, workflow)}`).join(",")}`;
}

/** What has been seen of each agent across polls: its state, its activity, and what it is doing now. */
type Watched = {
  state: AgentState;
  pulse: AgentPulse;
  action: string | undefined;
  actionAt: number | undefined;
  actionBefore: string | undefined;
  /** The session file the action was read from, and its size then. */
  tail: { path: string; size: number } | undefined;
};

/** Text of which only the cells in `changed` land bright at `level`; the rest is dim and does not move. */
function landingCells(text: string, changed: boolean[], level: number, theme: Theme): string {
  if (level <= 0) return theme.fg("dim", text);
  const bright = { fg: blend(theme.colors.dim, emphasisColor(theme), level / SETTLE_STEPS), bold: level >= SETTLE_STEPS / 2 };
  let out = "";
  let run = "";
  let lit = false;
  const flush = () => {
    if (run) out += lit ? theme.style(run, bright) : theme.fg("dim", run);
    run = "";
  };
  [...text].forEach((cell, index) => {
    const now = changed[index] ?? true;
    if (now !== lit) flush();
    lit = now;
    run += cell;
  });
  flush();
  return out;
}
const watched = new Map<string, Map<string, Watched>>();
const counted = new Map<string, { counts: Record<AgentState, number>; changedAt: Partial<Record<AgentState, number>> }>();
/** Until when a change seen in a poll is still settling on screen, by workflow. */
const settling = new Map<string, number>();

/** How long an action that has just changed takes to settle from bright. */
const LANDING_MS = 600;
/** How long a count that has just changed takes to settle from bright: 280 ms, as a row's changed text and its timer. */
const COUNT_LANDING_MS = 280;
/** The end of a session file is enough to find the tool call in flight. */
const SESSION_TAIL_BYTES = 64 * 1024;

/**
 * What a working agent does now, from the end of its session file. A session file only grows, so
 * one whose size has not changed since the last poll still holds the same call in flight: its
 * action is reused without reading and parsing the tail again.
 */
function sessionAction(path: string, seen: Watched | undefined): { action: string | undefined; tail: Watched["tail"] } {
  let file: number | undefined;
  try {
    file = openSync(path, "r");
    const size = fstatSync(file).size;
    if (seen?.tail?.path === path && seen.tail.size === size) return { action: seen.action, tail: seen.tail };
    const length = Math.min(size, SESSION_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, size - length);
    return { action: cleanValue(currentAction(buffer.toString("utf8"))), tail: { path, size } };
  } catch {
    // No session yet, or a layout this code does not know: the row keeps the agent's task.
    return { action: undefined, tail: undefined };
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

/** Puts one finish line in the transcript; set by registerSubagentTree. */
let appendFinish: (record: FinishRecord) => void = () => {};

const ended = (state: AgentState): state is "done" | "failed" => state === "done" || state === "failed";

/**
 * Take one poll of a workflow: note each agent's state and activity, and what each working agent
 * does now. Returns the calls seen to end, and those seen to start asking, since the last poll. An
 * agent seen for the first time is a baseline, so a call already over or asking when its tree is
 * restored or reloaded is not among them.
 */
function watch(wid: string, workflow: Workflow): { finished: FinishRecord[]; asked: AgentCall[] } {
  const finished: FinishRecord[] = [];
  const asked: AgentCall[] = [];
  const now = Date.now();
  const home = process.env.DSA_HOME || `${homedir()}/.pi/durable-subagents`;
  const before = watched.get(wid);
  const after = new Map<string, Watched>();
  for (const call of latestCalls(workflow.calls)) {
    const seen = before?.get(call.key);
    const pulse = observeAgent(seen?.pulse, call, now);
    const state = agentState(call, workflow);
    if (seen && !ended(seen.state) && ended(state)) finished.push(finishRecord(call, state));
    if (seen && seen.state !== "asking" && state === "asking") asked.push(call);
    const working = state === "working";
    const { action, tail } = working ? sessionAction(sessionPath(home, wid, call.key, call.gen), seen) : { action: undefined, tail: undefined };
    // The first sight of an agent is a baseline, so a tree that was reloaded or restored does not flash.
    const swapped = seen !== undefined && action !== undefined && action !== seen.action;
    const actionAt = swapped ? now : seen?.actionAt;
    after.set(call.key, { state, pulse, action, actionAt, actionBefore: swapped ? seen.action : seen?.actionBefore, tail });
    // A beat moves only a heartbeat that is drawn: a working agent's, with the setting on.
    if (pulse !== seen?.pulse && seen && working && treeSettings.heartbeat !== "none") settling.set(wid, now + BEAT_ENDS_MS);
    if (actionAt === now) settling.set(wid, Math.max(settling.get(wid) ?? 0, now + LANDING_MS));
  }
  watched.set(wid, after);
  // The count of each state, and when it last changed while watched, for the folded header.
  const counts = stateCounts(latestCalls(workflow.calls).map((call) => agentState(call, workflow)));
  const last = counted.get(wid);
  const changedAt = { ...last?.changedAt };
  if (last) {
    for (const state of COUNTED_STATES) {
      if (counts[state] === last.counts[state]) continue;
      changedAt[state] = now;
      settling.set(wid, Math.max(settling.get(wid) ?? 0, now + COUNT_LANDING_MS));
    }
  }
  counted.set(wid, { counts, changedAt });
  return { finished, asked };
}

function refresh(wid: string): void {
  const tracked = workflows.get(wid);
  const path = cliPath();
  if (!tracked || tracked.fetching || tracked.sample) return;
  if (!path) {
    tracked.failed = true;
    return;
  }
  tracked.fetching = true;
  execFile(process.execPath, [path, "status", wid, "--json"], { timeout: 10_000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
    tracked.fetching = false;
    const before = stateKey(tracked.workflow);
    try {
      if (error) throw error;
      const workflow = cleanValue(JSON.parse(stdout) as Workflow);
      if (!Array.isArray(workflow.calls)) throw new Error("no calls");
      // Seen live before and over now: it ended between two polls, so it is told once.
      const endedNow = tracked.workflow !== undefined && isLive(tracked.workflow) && !isLive(workflow);
      tracked.workflow = workflow;
      tracked.failed = false;
      const { finished, asked } = watch(wid, workflow);
      // A reply that lands after the session has shut down adds nothing to its transcript.
      if (active) {
        for (const record of finished) {
          appendFinish(record);
          toastFinished(record);
        }
        for (const call of asked) toastQuestion(call.key, call.agent, questionOf(call, workflow));
        const calls = latestCalls(workflow.calls);
        // A workflow of one call ends with that call, whose own toast says so.
        if (endedNow && calls.length > 1) {
          const ranMs = workflow.startedAt === undefined || workflow.endedAt === undefined ? undefined : workflow.endedAt - workflow.startedAt;
          toastWorkflowEnded(workflowName(wid, workflow, calls), calls.map((call) => agentState(call, workflow)), ranMs);
        }
      }
    } catch {
      // A pruned workflow or a busy orchestrator: keep what is known; the row falls back to the package's text.
      tracked.failed = true;
    }
    if (active) redraw(new Set([wid]), stateKey(tracked.workflow) !== before || tracked.failed);
    syncBoard();
  });
}

const BOARD_WIDGET = "subagent-board";
/** The states that keep a workflow on the board, in the order the board lists them: the one that needs the user first. */
const LIVE_STATES = ["asking", "working", "queued"] as const;
/** Where the board is drawn; set at session start when pi has a UI. */
let ui: ExtensionContext["ui"] | undefined;
let boardShown = false;
let boardRender: (() => void) | undefined;

/** What a workflow is called on the board: its name, the name its run call gave, what its calls make it (see unnamedWorkflow), or its id. */
function workflowName(wid: string, workflow: Workflow, calls: AgentCall[]): string {
  const given = [...records.values()].find((record) => record.wid === wid)?.args.name;
  return workflow.name || (typeof given === "string" && given) || unnamedWorkflow(calls) || wid;
}

/**
 * One board item for each workflow with a call working, asking or queued, from what the polls
 * have seen. A workflow whose last poll failed is left out until a poll answers again.
 */
function boardItems(): BoardItem[] {
  const items: BoardItem[] = [];
  const now = Date.now();
  for (const [wid, tracked] of workflows) {
    const workflow = tracked.workflow;
    if (!workflow || tracked.failed) continue;
    const calls = latestCalls(workflow.calls);
    const states = calls.map((call) => agentState(call, workflow));
    const state = LIVE_STATES.find((live) => states.includes(live));
    if (!state) continue;
    // The call in the workflow's state with the most tool calls speaks for it.
    const busiest = calls.filter((_, index) => states[index] === state).reduce((best, call) => ((call.tools ?? 0) > (best.tools ?? 0) ? call : best));
    const action =
      state === "asking"
        ? questionOf(busiest, workflow) || "waiting on your answer"
        : state === "queued"
          ? queuedText(busiest)
          : (watched.get(wid)?.get(busiest.key)?.action ?? "working");
    items.push({
      name: workflowName(wid, workflow, calls),
      state,
      done: states.filter((one) => one === "done").length,
      total: calls.length,
      key: busiest.key,
      agent: busiest.agent ?? "command",
      tools: busiest.tools ?? 0,
      action,
      ranMs: workflow.startedAt === undefined ? undefined : (workflow.endedAt ?? now) - workflow.startedAt,
    });
  }
  return items.sort((a, b) => LIVE_STATES.indexOf(a.state) - LIVE_STATES.indexOf(b.state));
}

/** The agents at work now in this session's workflows, from what the polls have seen (as boardItems reads them). */
function workingAgentCount(): number {
  let working = 0;
  for (const tracked of workflows.values()) {
    const workflow = tracked.workflow;
    if (!workflow || tracked.failed) continue;
    for (const call of latestCalls(workflow.calls)) if (agentState(call, workflow) === "working") working++;
  }
  return working;
}

/** Show the board while some workflow is live and remove it once none is; redraw it while shown. */
/** The board plugin is on: read when pi-tatui loads. */
let boardOn = true;

function syncBoard(): void {
  const live = boardOn && active && ui !== undefined && boardItems().length > 0;
  if (live && !boardShown) {
    ui?.setWidget(BOARD_WIDGET, (tui, theme) => {
      boardRender = () => tui.requestRender();
      const drawn = rowTheme(theme, "board");
      let items: BoardItem[] = [];
      const view = { render: (width: number) => boardLines((items = boardItems()), width, drawn), invalidate() {} };
      tagWords(view, "board", (lines) => boardWords(items, BOARD_LINES, lines));
      return view;
    });
    boardShown = true;
  } else if (!live && boardShown) {
    ui?.setWidget(BOARD_WIDGET, undefined);
    boardShown = false;
    boardRender = undefined;
  }
  boardRender?.();
}

/**
 * A workflow whose last status call failed (pruned, or the orchestrator is busy) is not polled
 * again on the timer; the next activity event of the package retries it.
 */
const needsPolling = (tracked: Tracked): boolean => !tracked.failed && (!tracked.workflow || isLive(tracked.workflow));

function tick(now: number): boolean {
  frame++;
  const live = new Set([...workflows].filter(([, tracked]) => needsPolling(tracked)).map(([wid]) => wid));
  // A change that is still settling keeps the timer alive one frame past its end, so the last
  // frame drawn is the resting one, also when the workflow itself has finished.
  const moving = new Set(live);
  for (const [wid, until] of settling) {
    if (now > until + 2 * FRAME_MS) settling.delete(wid);
    else moving.add(wid);
  }
  if (moving.size === 0 && !refreshAll) return false;
  if (frame % POLL_FRAMES === 0) {
    for (const wid of refreshAll ? workflows.keys() : live) refresh(wid);
    refreshAll = false;
  }
  redraw(moving);
  // The board's spinners and times move on the tree's frames; it is removed before they stop.
  boardRender?.();
  return true;
}

/** The tree's owner on the shared frame clock. */
const treeClock = {};

function animate(): void {
  runFrames(treeClock, tick);
}

function track(wid: string): void {
  if (workflows.has(wid)) return;
  workflows.set(wid, { workflow: undefined, failed: false, fetching: false });
  refresh(wid);
  animate();
}

const AGENT_STATUS: Record<AgentState, StatusState> = {
  working: "running",
  asking: "asking",
  queued: "waiting",
  done: "done",
  failed: "failed",
};

let treeSettings: TreeSettings = DEFAULT_TREE_SETTINGS;

/** Read the tree settings from the shared settings file. Returns what is wrong with them. */
export function loadTreeSettings(): string[] {
  applyTreeSettings(DEFAULT_TREE_SETTINGS);
  const text = settingsText();
  if (text === undefined) return [];
  const { tree, problems } = parseTreeSettings(text);
  applyTreeSettings(tree);
  return problems;
}

export function applyTreeSettings(settings: TreeSettings): void {
  treeSettings = settings;
  version++;
}

/** A slow rise and fall between 0 and 1, once every `periodMs`. Every caller keeps the period at a second or more. */
const breath = (now: number, periodMs: number): number => (Math.sin((now / periodMs) * 2 * Math.PI) + 1) / 2;

const ASKING_PILL = " ? asking ";
const WORKING_ARM_MS = 4_000;
const ASKING_ARM_MS = 3_000;
const QUEUED_BREATH_MS = 2_600;

/** The colour of an agent's branch arm: it carries the agent's state, so the rail can be read without the rows. */
function armColor(state: AgentState, place: number, theme: Theme, now: number): Color {
  const { border, accent, warning, error, success } = theme.colors;
  if (state === "working") return blend(border, accent, breath(now - place * 500, WORKING_ARM_MS), "srgb");
  if (state === "asking") return blend(border, warning, 0.5 + 0.5 * breath(now, ASKING_ARM_MS), "srgb");
  if (state === "failed") return error;
  if (state === "done") return blend(border, success, 0.55, "srgb");
  return border;
}

/** The two rail cells of a row: the stem blends from the arm of the row above into this row's arm. */
function rail(last: boolean, arm: Color, above: Color | undefined, theme: Theme): string {
  return theme.style(last ? "└" : "├", { fg: above ? blend(above, arm, 0.5, "srgb") : arm }) + theme.style("─", { fg: arm });
}

/** How many cells an agent's wave takes. Every row's marker column is this wide, so the names line up. */
const WAVE_CELLS = 4;

/** A one-cell marker in the marker column: padded to the wave's width when working agents draw waves. */
/** A glyph padded to the wave's width when rows draw waves, so every agent's text starts in one column. */
const marker = (glyph: string, wave = treeSettings.glyph === "wave"): string => (wave ? glyph + " ".repeat(WAVE_CELLS - 1) : glyph);

/**
 * A working agent's wave. Its shape is its role's (breathing-waves.ts); a role with no wave of its
 * own takes a shape by its place in the tree. `wavePlace` counts the earlier agents with the same
 * wave, which run a golden fraction of a period ahead, so none move in lockstep. Its colour is the
 * state, the same for every agent: accent while active, a flat warning floor once nothing has been
 * seen from the agent for a while.
 */
function agentWave(agent: string | undefined, place: number, wavePlace: number, seen: Watched | undefined, theme: Theme, now: number): string {
  if (waveIsQuiet(seen?.pulse.beats.at(-1), now)) return theme.style(flatWave(WAVE_CELLS), { fg: blend(theme.colors.dim, theme.colors.warning, 0.75, "srgb") });
  const role = roleWave(agent);
  const at = loopMs(now);
  const cells = role ? breathingGlyphs(role, at / 1000 + waveOffset(role, wavePlace), WAVE_CELLS) : waveGlyphs(place, WAVE_CELLS, at);
  return waveCellsText(cells, theme, "accent");
}

/**
 * An agent's dot-matrix loader in the marker column, padded to the wave's width: the loader of what
 * it does now (matrix-loaders.ts), its own by its key when that names no job or the pack has no
 * loaders by job. A quiet agent's loader
 * runs at a quarter of the speed; a failed one holds still, since its workflow may be over.
 */
function agentLoaderText(key: string, state: Exclude<AgentState, "done">, seen: Watched | undefined, theme: Theme, now: number): string {
  const [cells] = agentLoaderRows(key, state, seen, theme, now, "inline");
  return cells + " ".repeat(WAVE_CELLS - LOADER_CELLS.inline.columns);
}

/** An agent's loader at `size`, one string per cell row: the inline marker, or the badge of its opened panel. */
function agentLoaderRows(key: string, state: Exclude<AgentState, "done">, seen: Watched | undefined, theme: Theme, now: number, size: LoaderSize): string[] {
  const quiet = state === "working" && waveIsQuiet(seen?.pulse.beats.at(-1), now);
  return loaderText(packedLoader(agentLoader(state, seen?.action, key), key), theme, { now: state === "failed" ? 0 : now, key, size, quiet: state === "queued", slow: quiet ? 4 : 1 });
}

/** The badge and the gap after it: the opened panel's text starts this many columns in. */
const BADGE_COLUMNS = LOADER_CELLS.badge.columns + 2;
/** A panel narrower than this inside its border draws no badge: its text keeps the room. */
const BADGE_MIN_WIDTH = BADGE_COLUMNS + 16;

/** More agents than this do not fit as one glyph each; the folded header counts them instead. */
const GLYPH_MAP_AGENTS = 16;

/** The colour that stands for a state where no glyph can: the half-block map. */
function stateColor(state: AgentState, place: number, theme: Theme, now: number): Color {
  const { border, accent, warning, error, success } = theme.colors;
  if (state === "done") return success;
  if (state === "failed") return error;
  if (state === "queued") return border;
  if (state === "asking") return warning;
  return blend(border, accent, breath(now - place * 500, WORKING_ARM_MS), "srgb");
}

/** What a folded tree says after its call text: the agents' states in the drawing the settings pick. */
function foldedSummary(states: AgentState[], wid: string | undefined, theme: Theme, now: number): string {
  const kind = treeSettings.foldedHeader === "glyphs" && states.length > GLYPH_MAP_AGENTS ? "counts" : treeSettings.foldedHeader;
  if (kind === "glyphs") {
    // One space between glyphs: side by side, a check, a spinner and a cross run together.
    const map = states.map((state, place) => statusGlyph(AGENT_STATUS[state], theme, place)).join(" ");
    return `${map}   ${theme.fg("dim", finishedSummary(states))}`;
  }
  if (kind === "blocks") {
    // Two agents to a cell. Colour alone does not name a state, so the words follow.
    let map = "";
    for (let place = 0; place < states.length; place += 2) {
      const right = states[place + 1];
      map += theme.style("▌", { fg: stateColor(states[place], place, theme, now), ...(right ? { bg: stateColor(right, place + 1, theme, now) } : {}) });
    }
    return `${map}  ${theme.fg("dim", treeSummary(states))}`;
  }
  const counts = stateCounts(states);
  const changed = wid === undefined ? undefined : counted.get(wid)?.changedAt;
  return COUNTED_STATES.map((state) => {
    // A count lands bright when it changes; a count of zero stays, so the others keep their places.
    const level = changed?.[state] === undefined ? 0 : settleLevel(now - changed[state], COUNT_LANDING_MS);
    return `${statusGlyph(AGENT_STATUS[state], theme)} ${landingText(String(counts[state]), level, theme)}`;
  }).join("  ");
}

/** The heartbeat of a working agent, or blanks of the same width so the columns stay in line. */
function heartbeat(state: AgentState, seen: Watched | undefined, width: number, theme: Theme, now: number): string {
  const kind = width < HEARTBEAT_MIN_WIDTH ? "none" : treeSettings.heartbeat;
  if (kind === "none") return "";
  const beats = seen?.pulse.beats ?? [];
  if (kind === "cell") {
    if (state !== "working") return "  ";
    return ` ${theme.style(beatCell(beats, now), { fg: blend(theme.colors.border, theme.colors.accent, beatLevel(beats, now), "srgb") })}`;
  }
  if (state !== "working") return " ".repeat(TIDE_CELLS + 1);
  const tide = beatTide(beats, now);
  // Quiet for a while, the tide lies flat in the same warning floor colour as the agent's wave.
  if (waveIsQuiet(beats.at(-1), now)) return ` ${theme.style(tide.map((cell) => cell.glyph).join(""), { fg: blend(theme.colors.dim, theme.colors.warning, 0.75, "srgb") })}`;
  return ` ${tide.map((cell) => theme.style(cell.glyph, { fg: blend(theme.colors.dim, theme.colors.accent, cell.level, "srgb") })).join("")}`;
}

/** A pane narrower than 70 columns has no room for a heartbeat beside the summary. */
const HEARTBEAT_MIN_WIDTH = 69;
/** In a pane narrower than 64 columns an agent's row drops its call count and its column padding. */
const NARROW_WIDTH = TREE_NARROW_WIDTH;

const questionOf = (call: AgentCall, workflow: Workflow): string =>
  (workflow.attention?.find((item) => item.kind === "question" && item.call === call.callId)?.text ?? "").split("\n")[0].trim();

function agentRow(
  call: AgentCall,
  state: AgentState,
  task: string,
  place: number,
  wavePlace: number,
  rails: string,
  seen: Watched | undefined,
  question: string,
  record: TreeRecord,
  width: number,
  theme: Theme,
  now: number,
): string {
  const agent = truncateToWidth(call.agent ?? "command", AGENT_COLUMN - 1, "…", true);
  const pill = state === "asking" && treeSettings.asking === "pill";
  const beat = heartbeat(state, seen, width, theme, now);
  const note =
    state === "asking"
      ? pill
        ? ""
        : state
      : state === "failed"
        ? call.result?.status ?? "failed"
        : call.tools
          ? callCount(call.tools)
          : "";
  const ran = state === "queued" || call.startedAt === undefined ? undefined : (call.endedAt ?? now) - call.startedAt;
  // A narrow pane (a phone, a small split) drops the call count and sets the duration close, so the
  // time is never cut off and the task keeps some room.
  const narrow = width < NARROW_WIDTH;
  // A narrow pane (a phone) draws a working agent with a one-cell spinner, not the four-cell wave: its task gets the room.
  const wave = treeSettings.glyph === "wave" && !narrow;
  const noteColumn = narrow ? 0 : NOTE_COLUMN;
  const durationText = formatDuration(ran);
  const durationColumn = narrow ? visibleWidth(durationText) : DURATION_COLUMN;
  // A narrow row drops the "last" of "thinking · last ran npm test", in the action before as well, so the landing compares like with like.
  const action = narrow ? narrowAction(seen?.action) : seen?.action;
  const actionBefore = narrow ? narrowAction(seen?.actionBefore) : seen?.actionBefore;
  const fixed = 2 * record.outputPad + 5 + AGENT_COLUMN + 2 + noteColumn + durationColumn + visibleWidth(beat) + (pill ? ASKING_PILL.length - 1 : wave ? WAVE_CELLS - 1 : 0);
  // A working agent's row says what it does now, when that is known; a queued one says what it waits
  // for; an asking one gives its question, or points to the line under the pill that does.
  const said =
    state === "queued"
      ? queuedText(call)
      : state === "working"
        ? (action ?? task.split("\n")[0])
        : state === "asking"
          ? pill
            ? "waiting on your answer"
            : question || task.split("\n")[0]
          : task.split("\n")[0];
  // A call the run gave a key leads with it, so calls whose tasks start alike are told apart:
  // "finish-line · Repo: ~/dev/…". A narrow working row keeps its room for the action.
  const keyed = isExplicitKey(call.key) && (ended(state) || (state === "working" && !narrow));
  const lead = `${call.key} · `;
  const summary = truncatePlain(keyed && said ? lead + said : said || call.key, Math.max(8, width - fixed), true);
  // The key keeps the default ink and never lands; what follows it is drawn as the row's text alone would be.
  const named = keyed && summary.startsWith(lead);
  const body = named ? summary.slice(lead.length) : summary;
  const bodyText =
    state !== "working"
      ? state === "queued" || pill || named
        ? theme.fg("dim", body)
        : body
      : seen?.action !== undefined
        ? // The action lands bright when it changes and settles to dim; an agent that stays on one action stays flat.
          // Only what differs from the action before lights up: "reading auth.ts" to "reading session.ts" keeps "reading" still.
          landingCells(body, changedCharacters(actionBefore, body), seen.actionAt === undefined ? 0 : settleLevel(now - seen.actionAt, LANDING_MS), theme)
        : sweepText(body, now, theme);
  const summaryText = named ? `${call.key}${theme.fg("dim", " · ")}${bodyText}` : keyed ? summary : bodyText;
  // A queued agent's circle brightens and dims slowly in place; nothing else on its row moves.
  const pulse = breath(now, ASKING_ARM_MS);
  const glyph = pill
    ? // The pill's fill and ink rise and fall together, once in three seconds; its shape and place stay.
      theme.style(ASKING_PILL, {
        fg: blend(theme.colors.warning, emphasisColor(theme), 0.25 * pulse, "srgb"),
        bg: blend(theme.colors.selectedBg, theme.colors.warning, 0.16 + 0.14 * pulse, "srgb"),
        bold: true,
      })
    : wave && state !== "done" && loaderStyle() === "matrix"
      ? agentLoaderText(call.key, state, seen, theme, now)
      : state === "queued"
        ? marker(theme.style("○", { fg: blend(theme.colors.border, theme.colors.dim, breath(now, QUEUED_BREATH_MS), "srgb") }), wave)
        : state === "working" && wave
          ? agentWave(call.agent, place, wavePlace, seen, theme, now)
          : // Each agent's glyph moves in its own way, by its place in the tree, so agents working side by side are told apart.
            marker(statusGlyph(AGENT_STATUS[state], theme, place), wave);
  // A failed or asking agent says so by its glyph and colour too, so the note can go when there is no room.
  const noteText = narrow ? "" : truncatePlain(note, NOTE_COLUMN).padStart(NOTE_COLUMN);
  // The call count lands bright each time it is seen to rise.
  const counted = state === "working" && seen?.pulse.countChangedAt !== undefined ? settleLevel(now - seen.pulse.countChangedAt, COUNT_LANDING_MS) : 0;
  const line =
    " ".repeat(record.outputPad) +
    rails +
    ` ${glyph} ` +
    theme.fg(state === "failed" ? "error" : "dim", agent) +
    ` ${summaryText}${beat}  ` +
    (counted > 0
      ? // Only the digits that changed light up, and the count keeps its place at the right.
        landingCells(noteText, changedCells(callCount(seen?.pulse.toolsBefore ?? 0), noteText), counted, theme)
      : theme.fg(state === "asking" ? "warning" : state === "failed" ? "error" : "dim", noteText)) +
    heatText(durationText.padStart(durationColumn), ran, theme);
  // Measuring is cheaper than truncating, which walks every grapheme; a row that fits comes back as it is.
  return visibleWidth(line) <= width ? line : truncateToWidth(line, width, "…");
}

/**
 * The opened panel's text. With `badge` (an agent still at work, under matrix loaders) its loader is
 * drawn at full size beside the first two lines, and every line starts after it.
 */
function agentDetail(call: AgentCall, state: AgentState, task: string, workflow: Workflow, fullWidth: number, theme: Theme, badge?: string[]): string[] {
  const text = agentDetailText(call, state, task, workflow, badge ? fullWidth - BADGE_COLUMNS : fullWidth, theme);
  if (!badge) return text;
  return text.map((line, index) => `${badge[index] ?? " ".repeat(LOADER_CELLS.badge.columns)}  ${line}`);
}

function agentDetailText(call: AgentCall, state: AgentState, task: string, workflow: Workflow, width: number, theme: Theme): string[] {
  const out: string[] = [];
  const add = (text: string, color?: Parameters<Theme["fg"]>[0]) => {
    for (const raw of text.split("\n")) {
      for (const line of wrapTextWithAnsi(raw, width)) out.push(color ? theme.fg(color, line) : line);
    }
  };
  add("Task", "muted");
  add(task || call.key);
  out.push("");
  if (state === "done" || state === "failed") {
    add("Output", "muted");
    add(call.result?.output || "(no output)", state === "failed" ? "error" : "toolOutput");
  } else if (state === "queued") {
    add("Queued", "muted");
    add(call.queuedFor?.detail ?? "waiting to start", "toolOutput");
  } else if (state === "asking") {
    add("Question", "muted");
    add(workflow.attention?.find((item) => item.kind === "question" && item.call === call.callId)?.text ?? "", "warning");
  } else {
    add("Working", "muted");
    add(`${call.tools ?? 0} tool calls so far. Press ↓ on an empty editor for the live transcript.`, "toolOutput");
  }
  return out;
}

class TreeView implements Component {
  private cacheKey = "";
  private cache: string[] = [];

  /** The first line with something on it, as last drawn: where this view is on the screen. */
  firstLine(): string | undefined {
    return probeLine(this.cache);
  }
  private targets: LineTarget[] = [];
  /** The words the last draw put on its lines, for the word map. */
  private words: WordHint[] = [];
  private readonly id: string;
  /** Set again on every renderCall, so a view reused across a theme switch draws the new theme. */
  theme: Theme;

  constructor(id: string, theme: Theme) {
    this.id = id;
    this.theme = theme;
    tagWords(this, "subagent tree", () => this.words);
    // The scrollbar map marks a tree with an agent that asks the user something.
    markComponent(this, () => {
      const wid = records.get(id)?.wid;
      const workflow = wid === undefined ? undefined : workflows.get(wid)?.workflow;
      return workflow && latestCalls(workflow.calls).some((call) => agentState(call, workflow) === "asking") ? "question" : undefined;
    });
  }

  render(fullWidth: number): string[] {
    // The last cell stays blank: pi's full screen draws its scrollbar there.
    const width = fullWidth - 1;
    const hover = hoveredLine(this);
    const key = `${width}:${version}:${loaderStyle()}:${loaderPack()}:${records.get(this.id)?.drawn ?? 0}:${hover}`;
    if (key === this.cacheKey) return this.cache;
    const record = records.get(this.id);
    if (!record) return [];
    const theme = this.theme;
    const now = Date.now();
    const pad = " ".repeat(record.outputPad);
    const workflow = record.wid === undefined ? undefined : workflows.get(record.wid)?.workflow;
    const lines: string[] = [];
    const targets: LineTarget[] = [];
    const words: WordHint[] = [];

    const glyph = workflow
      ? theme.fg("muted", record.folded ? "▸" : "▾")
      : statusGlyph(record.status, theme);
    const head = record.callText?.render(Math.max(1, width - record.outputPad - 2)) ?? [TOOL];
    const calls = workflow ? latestCalls(workflow.calls) : [];
    const states = workflow ? calls.map((call) => agentState(call, workflow)) : [];
    head.forEach((line, index) => {
      let text = `${pad}${index === 0 ? glyph : " "} ${line.trimEnd()}`;
      if (workflow && index === head.length - 1) {
        const ran = workflow.startedAt === undefined ? undefined : (workflow.endedAt ?? now) - workflow.startedAt;
        const summary = [treeSummary(states, width < NARROW_WIDTH), formatDuration(ran)].filter(Boolean).join(" · ");
        // A folded tree that can still change shows its agents; a finished or open one, the words.
        const tail =
          record.folded && isLive(workflow)
            ? `  ${foldedSummary(states, record.wid, theme, now)}${theme.fg("dim", ` · ${formatDuration(ran)}`)}`
            : `  ${theme.fg("dim", summary)}`;
        // The count and the time are what the header is read for: the call text gives way to them.
        text = truncateToWidth(text, Math.max(8, width - visibleWidth(tail)), "…") + tail;
      }
      lines.push(truncateToWidth(text, width, "…"));
      targets.push({ kind: "header" });
    });

    if (workflow && !record.folded) {
      const seen = record.wid === undefined ? undefined : watched.get(record.wid);
      const rows = treeRows(states, treeSettings.foldFinished, record.finishedOpen);
      let above: Color | undefined;
      rows.forEach((row, at) => {
        const last = at === rows.length - 1;
        if (row.kind === "finished") {
          // While other agents still run, the finished ones share this row. A click lists them again.
          const arm = armColor("done", 0, theme, now);
          const text = `${row.count} agents done`;
          lines.push(truncateToWidth(`${pad}${rail(last, arm, above, theme)} ${marker(statusGlyph("done", theme), treeSettings.glyph === "wave" && width >= NARROW_WIDTH)} ${theme.fg("dim", text)} ${theme.fg("border", "· click to expand")}`, width, "…"));
          targets.push({ kind: "finished" });
          above = arm;
          return;
        }
        const index = row.index;
        const call = calls[index];
        const state = states[index];
        const task = taskOf(record.args, call.key);
        const arm = armColor(state, index, theme, now);
        const question = state === "asking" ? questionOf(call, workflow) : "";
        const wave = roleWave(call.agent);
        const wavePlace = wave ? calls.slice(0, index).filter((other) => roleWave(other.agent) === wave).length : 0;
        words.push(...agentRowWords(call, state, lines.length, now, { width, pill: treeSettings.asking === "pill" }));
        lines.push(agentRow(call, state, task, index, wavePlace, rail(last, arm, above, theme), seen?.get(call.key), question, record, width, theme, now));
        above = arm;
        targets.push({ kind: "row", key: call.key });
        if (question && treeSettings.asking === "pill") {
          // Under the pill, the question itself, hung from the agent's rail.
          const stem = last ? " " : theme.style("│", { fg: arm });
          lines.push(truncateToWidth(`${pad}${stem}  ${theme.style("└", { fg: arm })} ${theme.fg("text", `"${question}"`)}`, width, "…"));
          targets.push({ kind: "row", key: call.key });
        }
        if (record.open !== call.key) return;
        const indent = record.outputPad + 5;
        const boxWidth = Math.max(4, width - indent - record.outputPad);
        const inner = Math.max(1, boxWidth - 4);
        const badge = state !== "done" && loaderStyle() === "matrix" && inner >= BADGE_MIN_WIDTH ? agentLoaderRows(call.key, state, seen?.get(call.key), theme, now, "badge") : undefined;
        const body = agentDetail(call, state, task, workflow, inner, theme, badge);
        const visible = record.panelFull ? body : body.slice(0, PANEL_ROWS);
        const note =
          body.length > PANEL_ROWS ? panelNote(body.length, record.panelFull) : "";
        const title = [call.agent ?? "command", state, shortModel(call.model)].filter(Boolean).join(" · ");
        words.push(...panelTitleWords(call, state, lines.length));
        for (const line of boxLines(title, visible, note, boxWidth, theme)) {
          lines.push(truncateToWidth(" ".repeat(indent) + line, width));
          targets.push({ kind: "panel" });
        }
      });
    }
    if (record.result && (!workflow || record.expanded)) {
      for (const line of record.result.render(Math.max(1, width - record.outputPad - 4))) {
        lines.push(truncateToWidth(`${pad}  ${line}`, width, "…"));
        targets.push({ kind: "text" });
      }
    }
    const hoverTarget = hover === undefined ? undefined : targets[hover];
    if (hover !== undefined && workflow && (hoverTarget?.kind === "header" || hoverTarget?.kind === "row" || hoverTarget?.kind === "finished")) {
      lines[hover] = withRowBackground(lines[hover], "selectedBg", theme);
    }
    this.cacheKey = key;
    this.cache = expandTabs(lines);
    this.targets = targets;
    this.words = words;
    return this.cache;
  }

  handleMouse(event: TuiMouseEvent) {
    const record = records.get(this.id);
    const target = this.targets[event.y];
    if (!record || !target || target.kind === "text") return undefined;
    if (record.wid === undefined || !workflows.get(record.wid)?.workflow) return undefined;
    if (event.type === "move") {
      hoverLine(this, target.kind === "panel" ? undefined : event.y, () => record.invalidate());
      return undefined;
    }
    // The wheel is never taken: it always scrolls the transcript.
    if (event.type !== "click" || event.button !== "left") {
      return undefined;
    } else if (target.kind === "panel") {
      record.panelFull = !record.panelFull;
    } else if (target.kind === "finished") {
      record.finishedOpen = true;
    } else if (target.kind === "header") {
      record.folded = !record.folded;
      // Folding the tree also puts the finished agents back on their one row.
      record.finishedOpen = false;
    } else if (target.kind === "row") {
      record.open = record.open === target.key ? undefined : target.key;
      record.panelFull = false;
    }
    version++;
    record.invalidate();
    return { handled: true };
  }

  invalidate(): void {
    this.cacheKey = "";
  }
}

const EMPTY: Component = { render: () => [], invalidate() {} };

const newRecord = (): TreeRecord => ({
  args: {},
  wid: undefined,
  status: "running",
  expanded: false,
  outputPad: 1,
  invalidate: () => {},
  drawn: 0,
  callText: undefined,
  result: undefined,
  open: undefined,
  panelFull: false,
  folded: false,
  finishedOpen: false,
});

/**
 * `workflow`'s tree as the transcript draws a subagents call, for a sample outside the transcript
 * (/tatui-setup). It is never polled. `redraw` draws its next frame; `close` forgets it.
 */
export function sampleTree(workflow: Workflow, theme: Theme): { view: Component; redraw(): void; close(): void } {
  const id = `sample:${workflow.wid}`;
  const call: Component = { render: () => ["subagents run"], invalidate() {} };
  const record: TreeRecord = { ...newRecord(), args: { action: "run" }, wid: workflow.wid, outputPad: 0, callText: call };
  records.set(id, record);
  workflows.set(workflow.wid, { workflow, failed: true, fetching: false, sample: true });
  return {
    view: new TreeView(id, rowTheme(theme, "tree")),
    redraw: () => void record.drawn++,
    close: () => {
      records.delete(id);
      workflows.delete(workflow.wid);
    },
  };
}

/** The workflow a result started: `{wid}` alone is a run's reply; other replies carry more fields. */
function startedWorkflow(args: Record<string, unknown>, details: unknown): string | undefined {
  const reply = (details ?? {}) as Record<string, unknown>;
  const isRun = args.action === undefined || args.action === "run";
  return isRun && typeof reply.wid === "string" && reply.key === undefined && !Array.isArray(reply.calls) ? reply.wid : undefined;
}

export function registerSubagentTree(pi: ExtensionAPI): void {
  countWorkingAgents(workingAgentCount);
  if (pluginEnabled("finishLine")) appendFinish = (record) => pi.appendEntry(FINISH_ENTRY, record);
  boardOn = pluginEnabled("board");
  const treeOn = pluginEnabled("subagentTree");
  /** Whether a part that follows a workflow's status without its tree is on. */
  const statusFollowed = boardOn || pluginEnabled("finishLine") || pluginEnabled("toasts");
  // A finish line holds still: it never asks for a frame.
  pi.registerEntryRenderer<FinishRecord>(FINISH_ENTRY, (entry, _options, theme) => {
    const view = {
      render: (width: number) => (entry.data ? [finishLine(entry.data, width, rowTheme(theme, "finishLine"))] : []),
      invalidate() {},
    };
    markComponent(view, () => (entry.data?.state === "failed" ? "error" : entry.data ? "finished" : undefined));
    tagWords(view, "finish line", () => (entry.data ? finishWords(entry.data) : []));
    return view;
  });
  // Runs of another session or branch are not drawn here: drop them and stop polling their workflows.
  const prune = (ctx: ExtensionContext) => {
    const drawn = new Set<string>();
    for (const entry of ctx.sessionManager.getBranch()) {
      const message = entry.type === "message" ? (entry.message as { role?: string; content?: unknown }) : undefined;
      if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
      for (const part of message.content as { type?: string; id?: string; name?: string }[]) {
        if (part.type === "toolCall" && part.name === TOOL && part.id) drawn.add(part.id);
      }
    }
    for (const [id, record] of records) if (!drawn.has(id) && record.status !== "running") records.delete(id);
    const tracked = new Set([...records.values()].map((record) => record.wid));
    for (const wid of workflows.keys()) if (!tracked.has(wid)) workflows.delete(wid);
    // What was seen of a workflow goes with it.
    for (const map of [watched, counted, settling]) for (const wid of map.keys()) if (!workflows.has(wid)) map.delete(wid);
    syncBoard();
  };
  pi.on("agent_end", () => {
    // A subagents call with no result once the agent has stopped was interrupted: settle it, so it
    // neither shows as running for good nor survives the next session's pruning.
    for (const record of records.values()) {
      if (record.status !== "running") continue;
      record.status = "failed";
      version++;
      record.invalidate();
    }
  });
  pi.on("session_start", (_event, ctx) => {
    active = true;
    ui = ctx.hasUI ? ctx.ui : undefined;
    prune(ctx);
  });
  pi.on("session_tree", (_event, ctx) => prune(ctx));
  let stopListening: (() => void) | undefined;
  pi.on("session_shutdown", () => {
    // A status reply still on its way finds the session gone and draws nothing.
    active = false;
    stopListening?.();
    stopFrames(treeClock);
    syncBoard();
    ui = undefined;
  });
  stopListening = pi.events.on(ACTIVITY_CHANNEL, () => {
    if (workflows.size === 0) return;
    refreshAll = true;
    animate();
  });

  pi.registerToolRenderer((toolName, next) => {
    const inner = next();
    if (toolName !== TOOL || !inner) return inner;
    if (!treeOn) {
      const drawResult = inner.renderResult;
      if (!statusFollowed || !drawResult) return inner;
      return {
        ...inner,
        renderResult(result, options, theme, context) {
          const args = cleanValue((context.args ?? {}) as Record<string, unknown>);
          const wid = startedWorkflow(args, (result as { details?: unknown }).details);
          if (wid !== undefined && !records.has(context.toolCallId)) {
            records.set(context.toolCallId, { ...newRecord(), args, wid, status: "done" });
            track(wid);
          }
          return drawResult(result, options, theme, context);
        },
      };
    }
    return {
      renderShell: "self",
      renderCall(args, theme, context) {
        const id = context.toolCallId;
        let record = records.get(id);
        if (!record) {
          record = newRecord();
          records.set(id, record);
        }
        record.args = cleanValue((args ?? {}) as Record<string, unknown>);
        record.expanded = context.expanded;
        record.outputPad = context.outputPad;
        record.invalidate = context.invalidate;
        record.callText = inner.renderCall?.(args, theme, { ...context, lastComponent: record.callText });
        version++;
        const last = context.lastComponent;
        const view = last instanceof TreeView ? last : new TreeView(id, rowTheme(theme, "tree"));
        view.theme = rowTheme(theme, "tree");
        record.view = view;
        return view;
      },
      renderResult(result, options, theme, context) {
        const record = records.get(context.toolCallId);
        if (!record) return inner.renderResult?.(result, options, theme, context) ?? EMPTY;
        record.status = options.isPartial ? "running" : context.isError ? "failed" : "done";
        record.result = inner.renderResult?.(result, options, theme, { ...context, lastComponent: record.result });
        record.wid = startedWorkflow(record.args, (result as { details?: unknown }).details);
        if (record.wid !== undefined) track(record.wid);
        version++;
        return EMPTY;
      },
    };
  });
}
