// update_plan: a tool with which the agent lists the steps of its work, and the checklist that
// shows them above the editor: "━ ▸ · ·  1/4 steps · Running command…" over one line per step. A
// call draws nothing in the transcript unless tool output is expanded. The checklist goes away
// when every step is finished and the agent has stopped; an unfinished plan stays until the agent
// replaces or empties it. A plan longer than MAX_LISTED_STEPS draws a four-row window.
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { cleanValue, singleLine } from "./control-codes.ts";
import { phaseLineShown, setPlanStepText } from "./phase-line.ts";
import { pluginEnabled } from "./plugins.ts";
import { settingsText } from "./themes.ts";
import { SETTLE_MS, blend, emphasisColor, landingText, rowTheme, runningTimer, settledGlyph, statusGlyph, sweepText } from "./drawing.ts";
import { SETTLE_STEPS, formatDuration, settleLevel } from "./format.ts";
import { runFrames, stopFrames } from "./frame-clock.ts";
import {
  DEFAULT_PLAN_SETTINGS,
  PLAN_TOOL,
  STEP_STATUSES,
  activityText,
  needsFrames,
  parsePlanSettings,
  planFinished,
  planFromBranch,
  planProgress,
  planResultText,
  currentStep,
  listedStepLimit,
  planRows,
  earlierText,
  progressCells,
  progressText,
  revisionDelta,
  revisionText,
  stepDuration,
  trackSteps,
  workingText,
  type PlanRow,
  type PlanSettings,
  type PlanStep,
  type ProgressCell,
  type StepMark,
} from "./plan-format.ts";

const WIDGET = "plan-steps";
const EMPTY: Component = { render: () => [], invalidate() {} };

let planSettings: PlanSettings = DEFAULT_PLAN_SETTINGS;

/** Read the plan settings from the shared settings file. Returns what is wrong with them. */
export function loadPlanSettings(): string[] {
  planSettings = DEFAULT_PLAN_SETTINGS;
  const text = settingsText();
  if (text === undefined) return [];
  const { plan, problems } = parsePlanSettings(text);
  planSettings = plan;
  return problems;
}

/** Moves the plan between its line and its list to match the settings; set by registerPlanSteps. */
let planSettingsChanged: (() => void) | undefined;

export function applyPlanSettings(settings: PlanSettings): void {
  planSettings = settings;
  planSettingsChanged?.();
}

/** A step that has just become the active one lands this long: its title eases from bright to its own colour. */
const STEP_START_MS = 300;
/** The one-line plan names the next step only with this many columns free for it: "next: " and six more. */
const NEXT_STEP_MIN_COLUMNS = 12;

/**
 * A step's line. A step seen to end done or failed within SETTLE_MS eases its mark from the
 * emphasis colour to green or red; the title takes its resting colour at once.
 */
function stepLine(step: PlanStep, theme: Theme, settle = 0, started = 0): string {
  switch (step.status) {
    case "done":
      return `${settledGlyph("done", theme, settle)} ${theme.fg("dim", step.title)}`;
    case "failed":
      return `${settledGlyph("failed", theme, settle)} ${theme.fg("error", step.title)}`;
    case "skipped":
      return theme.fg("dim", `─ ${step.title} · skipped`);
    case "in_progress":
      return `${statusGlyph("running", theme)} ${
        started > 0 ? theme.style(step.title, { fg: blend(theme.colors.accent, emphasisColor(theme), started / SETTLE_STEPS, "srgb") }) : theme.fg("accent", step.title)
      }`;
    default:
      return `${statusGlyph("waiting", theme)} ${theme.fg("muted", step.title)}`;
  }
}

function cellText(cell: ProgressCell, theme: Theme): string {
  switch (cell.state) {
    case "done":
      return theme.fg("success", cell.glyph);
    case "failed":
      return theme.fg("error", cell.glyph);
    case "skipped":
      return theme.fg("dim", cell.glyph);
    case "pending":
      return theme.fg("border", cell.glyph);
    case "active":
      if (planSettings.progress === "wave") return theme.fg("accent", cell.glyph);
      return theme.style(cell.glyph, { fg: blend(theme.colors.accent, emphasisColor(theme), 0.25 + 0.45 * cell.level), bold: true });
  }
}

/** `left` with `right` at the right edge of `width`; `left` is cut short to make room. */
function atRightEdge(left: string, right: string, width: number): string {
  const room = width - visibleWidth(right) - 1;
  if (room < 1) return truncateToWidth(left, width, "…");
  const cut = truncateToWidth(left, room, "…");
  return `${cut}${" ".repeat(Math.max(1, width - visibleWidth(cut) - visibleWidth(right)))}${right}`;
}

export function registerPlanSteps(pi: ExtensionAPI): void {
  if (!pluginEnabled("planSteps")) return;
  let steps: PlanStep[] = [];
  /** When each step was seen to change; kept in step with `steps`. */
  let marks: StepMark[] = [];
  let agentRunning = false;
  /** Tool calls in flight, by id; the checklist names the one started last. */
  const toolsRunning = new Map<string, string>();
  let ui: ExtensionContext["ui"] | undefined;
  let requestRender: (() => void) | undefined;
  let terminalRows: (() => number) | undefined;
  /** Whether every step is listed; undefined until /plan is used, and then the setting no longer decides. */
  let listOpen: boolean | undefined;
  /** The text this file last gave the working line; undefined when the line has its own. */
  let workingMessage: string | undefined;
  /** The plan's owner on the shared frame clock. */
  const planClock = {};
  /** The step total's change at the last update, shown as "+2 steps" until the next one. */
  let revision: { delta: number; since: number } | undefined;

  function setSteps(given: PlanStep[], baseline: boolean): void {
    const next = cleanValue(given, singleLine);
    const delta = baseline ? undefined : revisionDelta(steps.length, next.length);
    revision = delta === undefined ? undefined : { delta, since: Date.now() };
    marks = trackSteps(marks, next, Date.now(), baseline);
    steps = next;
  }

  const revisionTag = (theme: Theme, now: number): string =>
    revision ? ` ${landingText(revisionText(revision.delta), settleLevel(now - revision.since, SETTLE_MS), theme)}` : "";

  const settleOf = (index: number, now: number): number => {
    const since = marks[index]?.since;
    const status = steps[index]?.status;
    return (status === "done" || status === "failed") && since !== undefined ? settleLevel(now - since, SETTLE_MS) : 0;
  };

  function rowLine(row: PlanRow, theme: Theme, now: number, width: number): string {
    if (row.kind === "rest") return `     ${row.count ? theme.fg("dim", `+${row.count} more ${row.count === 1 ? "step" : "steps"}`) : theme.fg("border", "last step")}`;
    if (row.kind === "earlier") {
      if (row.steps.length === 0) return `   ${theme.fg("border", "○")} ${theme.fg("dim", "no steps done yet")}`;
      const text = earlierText(row.done, row.skipped);
      const settle = Math.max(0, ...row.steps.map((index) => settleOf(index, now)));
      return `   ${settle > 0 ? landingText(text, settle, theme) : theme.fg("dim", text)}`;
    }
    const step = steps[row.index];
    const since = marks[row.index]?.since;
    // Only a start that was seen lands; a plan restored with a step already active stays still.
    const started = step.status === "in_progress" && since !== undefined ? settleLevel(now - since, STEP_START_MS) : 0;
    const line = `   ${stepLine(step, theme, settleOf(row.index, now), started)}`;
    // A step seen to start and finish keeps how long it ran.
    const ran = stepDuration(marks[row.index]);
    if (ran !== undefined) return atRightEdge(line, theme.fg("dim", formatDuration(ran)), width);
    // The active step's timer runs only while the agent works on it, and only from a start that was seen.
    if (step.status !== "in_progress" || !agentRunning || since === undefined) return line;
    const elapsed = now - since;
    // The same timer the tool rows use, so the user's timer settings apply here too.
    return atRightEdge(line, runningTimer(formatDuration(elapsed), elapsed, theme), width);
  }

  const checklist = (theme: Theme): Component => ({
    render(width: number): string[] {
      const now = Date.now();
      const progress = planProgress(steps);
      const notes = [progress.failed ? theme.fg("error", ` · ${progress.failed} failed`) : "", progress.skipped ? theme.fg("dim", ` · ${progress.skipped} skipped`) : ""].join("");
      const count = `${theme.fg("muted", `${progress.finished}/${progress.total} steps`)}${revisionTag(theme, now)}${notes}`;
      // The strip may take what is left after the count and a short activity text.
      const cells = progressCells(steps, planSettings.progress, now, width - visibleWidth(count) - 16);
      const lead = cells ? `${cells.map((cell) => cellText(cell, theme)).join(planSettings.progress === "pips" ? " " : "")}  ` : `${theme.fg("dim", "⋮")} `;
      // The phase line says what the agent is doing; with it on screen the plan does not say it again.
      const activity = agentRunning && !phaseLineShown() ?` · ${sweepText(activityText([...toolsRunning.values()].pop()), now, theme)}` : "";
      const open = listOpen ?? planSettings.list === "steps";
      const current = currentStep(steps);
      if (!open && current) {
        // One line: the step in hand, its place in the plan, and what went wrong before it. /plan lists every step.
        const since = marks[current.index]?.since;
        const active = current.step.status === "in_progress";
        const started = active && since !== undefined ? settleLevel(now - since, STEP_START_MS) : 0;
        const line = `   ${stepLine(current.step, theme, 0, started)} ${theme.fg("muted", current.place)}${revisionTag(theme, now)}${notes}`;
        if (!active || !agentRunning || since === undefined) {
          // The next step goes dim at the right edge, cut short or left out so the step in hand stays whole.
          const room = width - visibleWidth(line) - 2;
          if (!current.next || room < NEXT_STEP_MIN_COLUMNS) return [truncateToWidth(line, width, "…")];
          return [atRightEdge(line, theme.fg("dim", truncateToWidth(`next: ${current.next.title}`, room, "…")), width)];
        }
        return [truncateToWidth(atRightEdge(line, runningTimer(formatDuration(now - since), now - since, theme), width), width, "…")];
      }
      return [
        ...(planSettings.header ? [truncateToWidth(` ${lead}${count}${activity}`, width, "…")] : []),
        ...planRows(steps, listedStepLimit(terminalRows?.() ?? 24, planSettings.window)).map((row) => truncateToWidth(rowLine(row, theme, now, width), width, "…")),
      ];
    },
    invalidate() {},
  });

  /** Show, redraw or remove the checklist to match the plan and whether the agent runs. */
  function sync(): void {
    // While the agent works on a one-line plan, the working line under it would say "Working" beside
    // a second spinner. The step takes that line's text instead, and the plan draws no row of its own.
    const current = currentStep(steps);
    const merged = agentRunning && current !== undefined && !(listOpen ?? planSettings.list === "steps");
    const progress = planProgress(steps);
    const message = merged ? workingText(current, progress.failed, revision?.delta) : undefined;
    if (message !== workingMessage) {
      setPlanStepText(message);
      workingMessage = message;
    }
    const shown = !merged && steps.length > 0 && (agentRunning || !planFinished(steps));
    if (shown && !requestRender) {
      ui?.setWidget(WIDGET, (tui, theme) => {
        requestRender = () => tui.requestRender();
        terminalRows = () => tui.terminal.rows;
        return checklist(rowTheme(theme));
      });
    } else if (!shown && requestRender) {
      ui?.setWidget(WIDGET, undefined);
      requestRender = undefined;
    }
    requestRender?.();
    if (shown && needsFrames(agentRunning, marks, Date.now(), SETTLE_MS, revision?.since)) {
      // Each tick draws a frame; once nothing moves, that frame was the resting one and the ticks stop.
      runFrames(planClock, (now) => {
        requestRender?.();
        return needsFrames(agentRunning, marks, now, SETTLE_MS, revision?.since);
      });
    } else {
      stopFrames(planClock);
    }
  }

  planSettingsChanged = sync;

  function restore(ctx: ExtensionContext): void {
    ui = ctx.hasUI ? ctx.ui : undefined;
    // A restored plan is a baseline: nothing in it was seen to change.
    setSteps(planFromBranch(ctx.sessionManager.getBranch()), true);
    // A session or branch that was just opened has no agent run or tool call in flight.
    agentRunning = false;
    toolsRunning.clear();
    sync();
  }

  pi.on("session_start", (_event, ctx) => restore(ctx));
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("session_shutdown", () => {
    stopFrames(planClock);
    planSettingsChanged = undefined;
    ui?.setWidget(WIDGET, undefined);
    requestRender = undefined;
    terminalRows = undefined;
    ui = undefined;
  });
  pi.on("agent_start", () => {
    agentRunning = true;
    // A plan finished in an earlier run is history; this run starts without it.
    if (planFinished(steps)) setSteps([], false);
    sync();
  });
  pi.on("agent_end", () => {
    agentRunning = false;
    toolsRunning.clear();
    sync();
  });
  pi.on("tool_execution_start", (event) => {
    if (event.toolName !== PLAN_TOOL) toolsRunning.set(event.toolCallId, event.toolName);
  });
  pi.on("tool_execution_end", (event) => {
    toolsRunning.delete(event.toolCallId);
  });

  pi.registerCommand("plan", {
    description: "Switch the plan between one line and the full list of steps",
    handler: async (_args, ctx) => {
      listOpen = !(listOpen ?? planSettings.list === "steps");
      if (steps.length === 0) ctx.ui.notify("There is no plan in this session yet.", "info");
      sync();
    },
  });

  pi.registerTool({
    name: PLAN_TOOL,
    label: "Plan",
    description:
      "Show the user a checklist of the steps of the current work. Pass the complete list every time; it replaces the previous list. An empty list removes the checklist. Mark a step failed when it was tried and did not succeed, and skipped when it was left out on purpose; neither counts as done.",
    promptSnippet: "Show and update a checklist of the steps of multi-step work",
    promptGuidelines: [
      `For work that takes three or more distinct steps, call ${PLAN_TOOL} once at the start with every step, then again each time a step starts or finishes.`,
      `Pass the whole list to ${PLAN_TOOL} every time, with at most one step in_progress. Do not use ${PLAN_TOOL} for single-step work or to answer a question.`,
      `In ${PLAN_TOOL}, mark a step failed if it did not succeed, or skipped if you chose not to do it; never mark such a step done.`,
    ],
    parameters: Type.Object({
      steps: Type.Array(
        Type.Object({
          title: Type.String({ description: "The step as a short imperative phrase" }),
          status: StringEnum(STEP_STATUSES, { description: "pending, in_progress, done (succeeded), failed (tried and did not succeed) or skipped (left out on purpose)" }),
        }),
      ),
    }),
    async execute(_toolCallId, params) {
      setSteps(params.steps as PlanStep[], false);
      sync();
      return {
        content: [{ type: "text", text: planResultText(steps) }],
        details: { steps },
      };
    },
    renderShell: "self",
    renderCall(args, theme, context) {
      const given = cleanValue((args as { steps?: unknown } | undefined)?.steps, singleLine);
      const listed = (Array.isArray(given) ? given : []).filter(
        (step): step is PlanStep => typeof step?.title === "string" && typeof step?.status === "string",
      );
      // The checklist above the editor shows the plan, so a call draws nothing; expanded, it lists its steps.
      if (!context.expanded || listed.length === 0) return EMPTY;
      const pad = " ".repeat(context.outputPad);
      theme = rowTheme(theme);
      const lines = [`${pad}${theme.fg("muted", `Plan · ${progressText(planProgress(listed))}`)}`, ...listed.map((step) => `${pad}  ${stepLine(step, theme)}`)];
      // The last cell stays blank: pi's full screen draws its scrollbar there.
      return { render: (width: number) => lines.map((line) => truncateToWidth(line, width - 1, "…")), invalidate() {} };
    },
    renderResult: () => EMPTY,
  });
}
