// Pure logic for the Foot activity line: phase styles (#12 glyphs / #15 rail),
// waiting-for-you smooth white appear (#11), and aborted turn notice (#13). No pi imports.
import { describeCommand } from "./command-format.ts";
import { callKind, changedCharacters, commandLine, runningGlyph } from "./format.ts";
import { classifyGitCommand } from "./git-diagram-format.ts";
import { type BreathingWave, THINKING_WAVES, thinkingWave } from "./breathing-waves.ts";
import { COMET_WAKE, shapeWave } from "./state-waves.ts";
import { WAVE_SHAPES, rowWave } from "./wave-format.ts";

export const PHASE_STYLES = ["off", "swap", "glyphs", "rail"] as const;
export type PhaseStyle = (typeof PHASE_STYLES)[number];
export type PhaseSettings = { style: PhaseStyle };
export const DEFAULT_PHASE_SETTINGS: PhaseSettings = { style: "swap" };

/** Read `{ "phase": { "style": "off" | "swap" | "glyphs" | "rail" } }` from compact-tool-rows.json. */
export function parsePhaseSettings(source: string): { phase: PhaseSettings; problems: string[] } {
  const phase: PhaseSettings = { ...DEFAULT_PHASE_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(source) as { phase?: unknown } | null)?.phase;
  } catch {
    return { phase, problems: [] };
  }
  if (entries === undefined) return { phase, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    return { phase, problems: ['"phase" must be an object'] };
  }
  for (const [key, value] of Object.entries(entries)) {
    if (key !== "style") {
      problems.push(`"phase.${key}" is not a setting`);
    } else if (!PHASE_STYLES.includes(value as PhaseStyle)) {
      problems.push(`"phase.style" must be one of ${PHASE_STYLES.map((s) => JSON.stringify(s)).join(", ")}`);
    } else {
      phase.style = value as PhaseStyle;
    }
  }
  return { phase, problems };
}

export type AgentPhase = "idle" | "thinking" | "writing" | "tools" | "waiting" | "aborted";
export type PhaseColorToken = "accent" | "warning" | "dim";

/**
 * True when the phase-line widget draws a row for `phase` under `style`.
 * Waiting-for-you and Stopped-by-user always show; thinking/writing/tools show only when `style !== "off"`.
 */
export function shouldDrawPhase(phase: AgentPhase, style: PhaseStyle): boolean {
  if (phase === "idle") return false;
  if (phase === "waiting" || phase === "aborted") return true;
  return style !== "off";
}

/** Distinct one-cell glyph and theme token for each phase (Foot #12 + user request for glyph colouring). */
export function phaseVisual(phase: Exclude<AgentPhase, "idle">, style: PhaseStyle, now: number): {
  glyph: string;
  color: PhaseColorToken;
  label: string;
} {
  switch (phase) {
    case "thinking":
      return { glyph: style === "swap" ? "" : "⋮", color: "accent", label: "Thinking" };
    case "writing":
      return { glyph: style === "swap" ? "" : "▸", color: "accent", label: style === "rail" ? "Writing " : "Writing" };
    case "tools":
      return { glyph: style === "swap" ? "" : runningGlyph(now, 0), color: "accent", label: style === "rail" ? "Tools   " : "Running tools" };
    case "waiting":
      return { glyph: "▲", color: "warning", label: "Waiting for you" };
    case "aborted":
      return { glyph: "■", color: "dim", label: "Stopped by user" };
  }
}

/** Waiting-for-you two-stage settle (card #7, motion.md §4: 300 ms total: 100 ms rise + 200 ms settle). */
export const WAITING_RISE_MS = 100;
export const WAITING_SETTLE_MS = 200;
export const PHASE_SETTLE_MS = 200;
export const ABORT_SETTLE_MS = 300;

/**
 * Progress of the waiting-for-you entrance:
 * - "rise": amount goes 0 (dim) -> 1 (emphasisColor) over WAITING_RISE_MS
 * - "settle": amount goes 1 (emphasisColor) -> 0 (resting warning/text) over WAITING_SETTLE_MS
 * - "rest": amount is 0 (resting)
 */
export function waitingAppearProgress(sinceMs: number): { stage: "rise" | "settle" | "rest"; amount: number } {
  if (sinceMs <= 0) return { stage: "rise", amount: 0 };
  if (sinceMs < WAITING_RISE_MS) {
    const t = sinceMs / WAITING_RISE_MS;
    return { stage: "rise", amount: 1 - (1 - t) ** 3 };
  }
  const settleSince = sinceMs - WAITING_RISE_MS;
  if (settleSince < WAITING_SETTLE_MS) {
    const t = settleSince / WAITING_SETTLE_MS;
    return { stage: "settle", amount: (1 - t) ** 3 };
  }
  return { stage: "rest", amount: 0 };
}

/** The wave a running tool's row draws (wave-format.ts); undefined when the row keeps the default wave. */
export function toolWave(toolName: string, args: Record<string, unknown> | undefined): { shape: number; reverse: boolean } | undefined {
  if (toolName !== "bash") return rowWave(callKind(toolName));
  const command = commandLine(String(args?.command ?? ""));
  return rowWave("command", describeCommand(command).verb, classifyGitCommand(command)?.op);
}

/** A working state drawn on the editor border: the phase, or the plan step that takes its place. */
export type BorderState = "thinking" | "writing" | "tools" | "plan";

/** The border state of `phase`; undefined for the states that keep a row (waiting, stopped) and idle. */
export function borderState(phase: AgentPhase, planStep: string | undefined): BorderState | undefined {
  if (phase !== "thinking" && phase !== "writing" && phase !== "tools") return undefined;
  return planStep ? "plan" : phase;
}

/**
 * The theme token of a border state's colour. Phases are categories here, like tool verbs: thinking
 * takes pi's colour for the thinking level, writing text, tools mdLink, a plan step accent.
 */
export function stateToken(state: BorderState, thinkingLevel: string): string {
  if (state === "thinking") return `thinking${thinkingLevel.charAt(0).toUpperCase()}${thinkingLevel.slice(1)}`;
  return state === "writing" ? "text" : state === "tools" ? "mdLink" : "accent";
}

const shapeNamed = (name: string): number => WAVE_SHAPES.findIndex((shape) => shape.name === name);

/**
 * The wave of a border state: the thinking level's strip, the newest running tool's row wave (comet
 * when its row keeps the default), comet wake for writing, ribbon for a plan step.
 */
export function stateWave(state: BorderState, thinkingLevel: string, tool: ReturnType<typeof toolWave>): BreathingWave {
  if (state === "thinking") return thinkingWave(thinkingLevel) ?? THINKING_WAVES[1];
  if (state === "writing") return COMET_WAKE;
  if (state === "plan") return shapeWave(shapeNamed("ribbon"));
  return tool ? shapeWave(tool.shape, tool.reverse) : shapeWave(shapeNamed("comet"));
}

/** What eases in when text changes: each word with a changed character (labels), or each changed character (reasons). */
export type EaseUnit = "word" | "character";

/**
 * `after` in runs that ease in (`changed`) and runs that keep still, compared with `before` place by
 * place; all of it eases without a `before`. In a word unit, spaces keep still: they have no ink.
 */
export function changeRuns(before: string | undefined, after: string, unit: EaseUnit): { text: string; changed: boolean }[] {
  const characters = [...after];
  const changed = changedCharacters(before, after);
  if (unit === "word") {
    let start = 0;
    for (let i = 0; i <= characters.length; i++) {
      if (i < characters.length && characters[i] !== " ") continue;
      changed.fill(changed.slice(start, i).some(Boolean), start, i);
      if (i < characters.length) changed[i] = false;
      start = i + 1;
    }
  }
  const runs: { text: string; changed: boolean }[] = [];
  characters.forEach((character, i) => {
    const last = runs[runs.length - 1];
    if (last?.changed === changed[i]) last.text += character;
    else runs.push({ text: character, changed: changed[i] });
  });
  return runs;
}

/** Classify a pi `message_update` assistantMessageEvent type into an agent phase. */
export function phaseFromStreamEvent(eventType: unknown): "thinking" | "writing" | "tools" | undefined {
  if (typeof eventType !== "string") return undefined;
  if (eventType.startsWith("thinking")) return "thinking";
  if (eventType.startsWith("text")) return "writing";
  if (eventType.startsWith("toolcall")) return "tools";
  return undefined;
}
