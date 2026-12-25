// The plan the agent keeps with update_plan: an ordered list of steps, each with a status.

export const PLAN_TOOL = "update_plan";
export const STEP_STATUSES = ["pending", "in_progress", "done", "failed", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];
export type PlanStep = { title: string; status: StepStatus };

/** A finished step needs no more work: done, failed or skipped. Only "done" counts as success. */
export function isFinished(status: StepStatus): boolean {
  return status === "done" || status === "failed" || status === "skipped";
}

/** Every step is finished, so the plan can leave the screen once the agent stops. An empty plan is not. */
export function planFinished(steps: PlanStep[]): boolean {
  return steps.length > 0 && steps.every((step) => isFinished(step.status));
}

export type PlanProgress = { done: number; failed: number; skipped: number; finished: number; total: number; current: string | undefined };

/** `finished` is what the N of "N/M steps" counts; `done` is only the steps that succeeded. */
export function planProgress(steps: PlanStep[]): PlanProgress {
  const current = steps.find((step) => step.status === "in_progress") ?? steps.find((step) => step.status === "pending");
  const count = (status: StepStatus) => steps.filter((step) => step.status === status).length;
  const [done, failed, skipped] = [count("done"), count("failed"), count("skipped")];
  return { done, failed, skipped, finished: done + failed + skipped, total: steps.length, current: current?.title };
}

/** "3/5 steps · 1 failed · 1 skipped": the count never reads as success when a step failed or was skipped. */
export function progressText(progress: PlanProgress): string {
  const notes = [progress.failed ? `${progress.failed} failed` : "", progress.skipped ? `${progress.skipped} skipped` : ""].filter(Boolean);
  return [`${progress.finished}/${progress.total} steps`, ...notes].join(" · ");
}

/** The tool result the model reads: "Plan updated: 2/4 steps done, 1 failed." */
export function planResultText(steps: PlanStep[]): string {
  if (steps.length === 0) return "Plan removed.";
  const { done, failed, skipped, total } = planProgress(steps);
  const notes = [failed ? `, ${failed} failed` : "", skipped ? `, ${skipped} skipped` : ""].join("");
  return `Plan updated: ${done}/${total} steps done${notes}.`;
}

/** Plans with more steps than this draw the four-row window; shorter plans list every step. */
export const MAX_LISTED_STEPS = 8;

/**
 * One row of the checklist under its header: a step by its place in the plan, the finished steps
 * the window leaves out (`steps` are their places), or the count of open steps with no row of their own.
 */
export type PlanRow =
  | { kind: "step"; index: number }
  | { kind: "earlier"; done: number; skipped: number; steps: number[] }
  | { kind: "rest"; count: number };

/**
 * A plan of up to MAX_LISTED_STEPS steps lists them all. A longer one draws a window: a count of
 * the finished steps, the active step, the next step and a count of the rest. A failed step is
 * never folded into the count; it keeps its own row, in plan order.
 */
export function planRows(steps: PlanStep[], maxListed = MAX_LISTED_STEPS): PlanRow[] {
  if (steps.length <= maxListed) return steps.map((_, index) => ({ kind: "step", index }));
  const active = steps.findIndex((step) => step.status === "in_progress");
  const current = active !== -1 ? active : steps.findIndex((step) => step.status === "pending");
  const next = current === -1 ? -1 : steps.findIndex((step, index) => index > current && step.status === "pending");
  const shown = new Set(steps.flatMap((step, index) => (step.status === "failed" || index === current || index === next ? [index] : [])));
  const folded = steps.flatMap((step, index) => (!shown.has(index) && (step.status === "done" || step.status === "skipped") ? [index] : []));
  const skipped = folded.filter((index) => steps[index].status === "skipped").length;
  const rest = steps.filter((step, index) => !shown.has(index) && !isFinished(step.status)).length;
  return [
    { kind: "earlier", done: folded.length - skipped, skipped, steps: folded },
    ...[...shown].sort((a, b) => a - b).map((index): PlanRow => ({ kind: "step", index })),
    ...(next !== -1 || rest > 0 ? [{ kind: "rest" as const, count: rest }] : []),
  ];
}

/** Nerd Font check_all (U+F012D): the finished steps the window folds away. */
export const DONE_MARK = "\u{F012D}";

/** The folded row's text: "󰄭 3", then "─ 1 skipped" when steps were skipped. */
export function earlierText(done: number, skipped: number): string {
  return [done ? `${DONE_MARK} ${done}` : "", skipped ? `─ ${skipped} skipped` : ""].filter(Boolean).join(" · ");
}

export const PROGRESS_KINDS = ["pips", "wave", "cell", "none"] as const;

/** How the plan checklist is drawn. */
export type PlanSettings = {
  /** Beside the step count: one pip per step, one braille cell per step, one braille cell for the plan, or the count alone. */
  progress: (typeof PROGRESS_KINDS)[number];
  /** The line above the steps: the progress strip, the count and what the agent is doing. Off: the steps alone. */
  header: boolean;
  /** A plan of more than MAX_LISTED_STEPS steps draws the four-row window. Off: every step has its row while the list fits in a third of the terminal. */
  window: boolean;
  /** How the plan starts out: one line with the step in hand, or every step. The /plan command switches between them. */
  list: (typeof LIST_KINDS)[number];
};

/**
 * The plan on one line: the step in hand and its place, "9/10" + "Subagents". The step in hand is
 * the one in progress, or else the first one pending; `next` is the first pending step after it.
 * Undefined once no step is open.
 */
export function currentStep(steps: PlanStep[]): { index: number; place: string; step: PlanStep; next: PlanStep | undefined } | undefined {
  const active = steps.findIndex((step) => step.status === "in_progress");
  const index = active !== -1 ? active : steps.findIndex((step) => step.status === "pending");
  if (index === -1) return undefined;
  const next = steps.find((step, later) => later > index && step.status === "pending");
  return { index, place: `${index + 1}/${steps.length}`, step: steps[index], next };
}

/** How many steps an update added (or, below 0, removed) to a plan that stays; undefined when the total holds or the plan starts or ends. */
export function revisionDelta(before: number, after: number): number | undefined {
  return before > 0 && after > 0 && after !== before ? after - before : undefined;
}

export function revisionText(delta: number): string {
  return `${delta > 0 ? "+" : "-"}${Math.abs(delta)} ${Math.abs(delta) === 1 ? "step" : "steps"}`;
}

/** The working line's text for a one-line plan: "Fix the test 2/5 +2 steps · 1 failed". */
export function workingText(current: { place: string; step: PlanStep }, failed: number, delta: number | undefined): string {
  return `${current.step.title} ${current.place}${delta === undefined ? "" : ` ${revisionText(delta)}`}${failed ? ` · ${failed} failed` : ""}`;
}

export const LIST_KINDS = ["line", "steps"] as const;

/** The window's own height: a count, the active step, the next step, the rest. */
const WINDOW_ROWS = 4;
/** The share of the terminal's rows the step list may take before it gives way to the window. */
const PLAN_SHARE = 1 / 3;

/**
 * How many steps may be listed one to a row in a terminal of `terminalRows` rows. A plan with more
 * steps draws the window, so the list never takes over a short pane. With `window` on, a long plan
 * draws the window in a tall pane too.
 */
export function listedStepLimit(terminalRows: number, window: boolean): number {
  const fits = Math.max(WINDOW_ROWS, Math.floor(terminalRows * PLAN_SHARE));
  return window ? Math.min(MAX_LISTED_STEPS, fits) : fits;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = { progress: "pips", header: false, window: false, list: "line" };

/** Read `{ "plan": { ... } }` from the settings file's text. A wrong entry keeps its default and is reported. */
export function parsePlanSettings(source: string): { plan: PlanSettings; problems: string[] } {
  const plan = { ...DEFAULT_PLAN_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(source) as { plan?: unknown } | null)?.plan;
  } catch {
    return { plan, problems: [] }; // The colour settings report a file that is not JSON.
  }
  if (entries === undefined) return { plan, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { plan, problems: ['"plan" must be an object'] };
  const choices: Record<string, readonly unknown[]> = { progress: PROGRESS_KINDS, header: [true, false], window: [true, false], list: LIST_KINDS };
  for (const [key, value] of Object.entries(entries)) {
    if (!Object.hasOwn(choices, key)) problems.push(`"plan.${key}" is not a setting`);
    else if (!choices[key].includes(value)) problems.push(`"plan.${key}" must be one of ${choices[key].map((choice) => JSON.stringify(choice)).join(", ")}`);
    else (plan as Record<string, unknown>)[key] = value;
  }
  return { plan, problems };
}

/** More steps than this, and the header shows the count alone. */
export const MAX_PROGRESS_CELLS = 16;

/** One cell of the progress strip. `level` (0 to 1) is how far the active pip has pulsed toward bright. */
export type ProgressCell = { glyph: string; state: "done" | "active" | "pending" | "failed" | "skipped"; level: number };

/** The active pip brightens and dims once in this many milliseconds: slower than once a second. */
export const PIP_PULSE_MS = 1_400;
/** The active braille cell's wave advances this many radians per millisecond (one cycle in about 1.3 s). */
const WAVE_SPEED = 0.0048;

const BRAILLE_LEFT = [0x40, 0x04, 0x02, 0x01];
const BRAILLE_RIGHT = [0x80, 0x20, 0x10, 0x08];

/** A braille cell filled from the bottom: `left` and `right` dots high, each 0 to 4. */
export function brailleColumns(left: number, right: number): string {
  let bits = 0;
  for (let row = 0; row < left; row++) bits |= BRAILLE_LEFT[row];
  for (let row = 0; row < right; row++) bits |= BRAILLE_RIGHT[row];
  return String.fromCodePoint(0x2800 | bits);
}

/** The order a plan's cell fills in: bottom row first, left dot then right. */
const CELL_DOTS = [0x40, 0x80, 0x04, 0x20, 0x02, 0x10, 0x01, 0x08];

/** The plan's one cell: a dot per eighth of the steps finished; while a step runs, the next dot blinks. */
function planCell(steps: PlanStep[], now: number): ProgressCell {
  const finished = steps.filter((step) => isFinished(step.status)).length;
  const filled = finished === steps.length ? 8 : Math.min(7, Math.max(finished ? 1 : 0, Math.round((finished / steps.length) * 8)));
  let bits = CELL_DOTS.slice(0, filled).reduce((all, dot) => all | dot, 0);
  if (filled < 8 && steps.some((step) => step.status === "in_progress") && now % PIP_PULSE_MS < PIP_PULSE_MS / 2) bits |= CELL_DOTS[filled];
  return { glyph: String.fromCodePoint(0x2800 | bits), state: finished ? "done" : "pending", level: 0 };
}

const PIP_GLYPHS = { done: "━", active: "▸", pending: "·", failed: "✗", skipped: "─" };
const WAVE_GLYPHS = { done: brailleColumns(4, 4), pending: brailleColumns(1, 1), failed: "✗", skipped: "⠒" };

/** The columns a strip of `cells` takes: pips have a space between them so no two touch. */
export function stripWidth(kind: PlanSettings["progress"], cells: number): number {
  return kind === "pips" ? Math.max(0, 2 * cells - 1) : kind === "wave" ? cells : kind === "cell" ? 1 : 0;
}

/**
 * The strip beside the step count, one cell per step in plan order ("cell": one for the plan). Undefined when the settings
 * pick none, when there are more than MAX_PROGRESS_CELLS steps, or when the strip needs more than
 * `room` columns; the header then shows the count alone.
 */
export function progressCells(steps: PlanStep[], kind: PlanSettings["progress"], now: number, room: number): ProgressCell[] | undefined {
  if (kind === "none" || steps.length === 0 || stripWidth(kind, steps.length) > room) return undefined;
  if (kind === "cell") return [planCell(steps, now)];
  if (steps.length > MAX_PROGRESS_CELLS) return undefined;
  const active = steps.findIndex((step) => step.status === "in_progress");
  return steps.map((step, index): ProgressCell => {
    const state = index === active ? "active" : step.status === "in_progress" ? "pending" : step.status;
    if (state !== "active") return { glyph: (kind === "pips" ? PIP_GLYPHS : WAVE_GLYPHS)[state], state, level: 0 };
    if (kind === "pips") return { glyph: PIP_GLYPHS.active, state, level: (Math.sin((now / PIP_PULSE_MS) * 2 * Math.PI) + 1) / 2 };
    // The two columns rise and fall half a cycle apart, so the cell is never flat (pending) or full (done).
    const phase = now * WAVE_SPEED;
    const height = (offset: number) => 1 + Math.round(((Math.sin(phase - offset) + 1) / 2) * 3);
    return { glyph: brailleColumns(height(0), height(Math.PI)), state, level: 0 };
  });
}

/** What has been seen of one step: its status, and when it was last seen to change and to start. */
export type StepMark = { title: string; status: StepStatus; since: number | undefined; started: number | undefined };

/** How long a step seen to start and then end done or failed ran; undefined otherwise. */
export function stepDuration(mark: StepMark | undefined): number | undefined {
  if (!mark || (mark.status !== "done" && mark.status !== "failed")) return undefined;
  return mark.started !== undefined && mark.since !== undefined ? mark.since - mark.started : undefined;
}

/**
 * Take a new plan, one mark per step in plan order. A step is matched to the earlier plan by its
 * title and which repeat of that title it is, so a reworded step is a new step. With `baseline`
 * (a plan restored with a session or a reload) nothing is a change, so no timer is invented and
 * nothing flashes. Otherwise a changed status is stamped `now`, and so is a new step that arrives
 * in progress; a new step that arrives finished was not seen to finish.
 */
export function trackSteps(previous: StepMark[], steps: PlanStep[], now: number, baseline: boolean): StepMark[] {
  const key = (title: string, seen: Map<string, number>) => {
    const repeat = seen.get(title) ?? 0;
    seen.set(title, repeat + 1);
    return `${repeat}\u0000${title}`;
  };
  const before = new Map<string, StepMark>();
  const seenBefore = new Map<string, number>();
  for (const mark of previous) before.set(key(mark.title, seenBefore), mark);
  const seen = new Map<string, number>();
  return steps.map(({ title, status }) => {
    const old = before.get(key(title, seen));
    if (baseline) return { title, status, since: undefined, started: undefined };
    if (old) {
      if (old.status === status) return old;
      return { title, status, since: now, started: status === "in_progress" ? now : old.started };
    }
    const since = status === "in_progress" ? now : undefined;
    return { title, status, since, started: since };
  });
}

/**
 * Whether the checklist needs frames now: while the agent runs (the activity text, the active
 * step's timer, the pips or the wave move) and while a step seen to end done or failed within
 * `settleMs` still settles, or a revision tag made at `revisedAt` still lands.
 */
export function needsFrames(agentRunning: boolean, marks: StepMark[], now: number, settleMs: number, revisedAt?: number): boolean {
  if (revisedAt !== undefined && now - revisedAt < settleMs) return true;
  return agentRunning || marks.some((mark) => (mark.status === "done" || mark.status === "failed") && mark.since !== undefined && now - mark.since < settleMs);
}

type BranchEntry = { type: string; message?: { role?: string; toolName?: string; details?: unknown } };

/** The plan as the latest update_plan result on the session branch left it. */
export function planFromBranch(entries: BranchEntry[]): PlanStep[] {
  for (let index = entries.length - 1; index >= 0; index--) {
    const message = entries[index].type === "message" ? entries[index].message : undefined;
    if (message?.role !== "toolResult" || message.toolName !== PLAN_TOOL) continue;
    const steps = (message.details as { steps?: unknown } | undefined)?.steps;
    return Array.isArray(steps) ? (steps as PlanStep[]) : [];
  }
  return [];
}

/** What the agent is doing, from the tool it started last: "Running command…". */
export function activityText(toolName: string | undefined): string {
  switch (toolName) {
    case undefined:
      return "Thinking…";
    case "bash":
      return "Running command…";
    case "read":
    case "ls":
      return "Reading files…";
    case "edit":
    case "write":
      return "Editing files…";
    case "grep":
    case "find":
      return "Searching…";
    case "web_explore":
      return "Searching the web…";
    case "subagents":
      return "Running subagents…";
    default:
      return "Working…";
  }
}
