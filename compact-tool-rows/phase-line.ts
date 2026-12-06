// What the agent is doing. Thinking, writing, running tools and a plan step go on pi's working status,
// which pi-spark draws on the editor border: a 6-cell wave, the word and the timer, each state in its
// own colour, in place of pi's spinner and "Working". Waiting for you (#11) and a stopped turn (#13)
// keep a row above the editor, since pi shows no working status then.
import { existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Color, Component } from "@earendil-works/pi-tui";
import { COLOR_SETTINGS_PATH, blend, emphasisColor, rowTheme, tuiPaintRuns } from "./drawing.ts";
import { SETTLE_STEPS, formatDuration, formatRunningDuration, settleLevel } from "./format.ts";
import { EKG, stateGlyphs } from "./state-waves.ts";
import { FRAME_MS, runFrames, stopFrames } from "./frame-clock.ts";
import {
  ABORT_SETTLE_MS,
  type AgentPhase,
  DEFAULT_PHASE_SETTINGS,
  PHASE_SETTLE_MS,
  type PhaseSettings,
  WAITING_RISE_MS,
  WAITING_SETTLE_MS,
  borderState,
  changeRuns,
  parsePhaseSettings,
  stateToken,
  stateWave,
  toolWave,
  phaseFromStreamEvent,
  phaseVisual,
  shouldDrawPhase,
  waitingAppearProgress,
} from "./phase-format.ts";

const WIDGET = "phase-line";

let phaseSettings: PhaseSettings = { ...DEFAULT_PHASE_SETTINGS };
let currentPhase: AgentPhase = "idle";
/** The plan step that takes the phase word's place on the border (plan-steps.ts), with its place in the plan. */
let planStepText: string | undefined;
let planStepChanged: (() => void) | undefined;

/** True while the phase shows, on its row or on the border. */
export function phaseLineShown(): boolean {
  return shouldDrawPhase(currentPhase, phaseSettings.style);
}

/** Set the plan step the working status shows; undefined gives the phase word back. This line owns the working message. */
export function setPlanStepText(text: string | undefined): void {
  planStepText = text;
  planStepChanged?.();
}

/** Read `{ "phase": ... }` from compact-tool-rows.json. Call at session_start from index.ts. */
export function loadPhaseSettings(): string[] {
  phaseSettings = { ...DEFAULT_PHASE_SETTINGS };
  if (!existsSync(COLOR_SETTINGS_PATH)) return [];
  const { phase, problems } = parsePhaseSettings(readFileSync(COLOR_SETTINGS_PATH, "utf8"));
  phaseSettings = phase;
  return problems;
}

export function applyPhaseSettings(settings: PhaseSettings): void {
  phaseSettings = settings;
}

export function registerPhaseLine(pi: ExtensionAPI): void {
  const owner = {};
  let ui: ExtensionContext["ui"] | undefined;
  let requestRender: (() => void) | undefined;

  let priorPhase: AgentPhase = "idle";
  let turnActive = false;
  let phaseAt = 0;
  let turnStartedAt = 0;
  let abortedDurationMs: number | undefined;
  let waitingReason = "";
  let subagentAsking = false;
  /** The reason shown before the last change of reason while waiting; undefined when none. */
  let reasonBefore: string | undefined;
  let reasonAt = 0;
  /** Running top-level tool calls by id, oldest first, with the wave each one's row draws. */
  const runningTools = new Map<string, ReturnType<typeof toolWave>>();
  /** The working message this line set, or undefined while pi's own spinner and message show. */
  let borderText: string | undefined;
  /** The message given to pi while it keeps its own spinner (the "off" style): the plan step, or pi's default. */
  let plainText: string | undefined;
  /** The state word on the border, the one before it, and when it changed: its changed words ease in. */
  let borderWord: string | undefined;
  let wordBefore: string | undefined;
  let wordAt = 0;

  /** The working status for now: wave, word and timer; empty while waiting; undefined to leave pi's own. */
  const borderLine = (now: number): string | undefined => {
    if (!ui || !turnActive || phaseSettings.style === "off") return undefined;
    const state = borderState(currentPhase, planStepText);
    if (!state) return "";
    const theme = rowTheme(ui.theme);
    const level = pi.getThinkingLevel();
    const token = stateToken(state, level);
    const ink = (theme.colors as Record<string, Color | undefined>)[token];
    if (!ink) return undefined;
    const wave = stateGlyphs(stateWave(state, level, [...runningTools.values()].pop()), now / 1000)
      .map(({ glyph, level: lit }) => theme.style(glyph, { fg: blend(theme.colors.dim, ink, 0.35 + 0.65 * lit, "srgb") }))
      .join("");
    const word = state === "plan" ? (planStepText ?? "") : phaseVisual(state, "swap", now).label;
    if (word !== borderWord) {
      wordBefore = borderWord;
      borderWord = word;
      wordAt = now;
    }
    // The words that changed ease in from emphasis; without tui the whole word does. At rest the word
    // takes the theme's own codes for its token: text, for one, is the terminal's default colour.
    const settle = settleLevel(now - wordAt, PHASE_SETTLE_MS);
    const fresh = blend(ink, emphasisColor(theme), settle / SETTLE_STEPS);
    const runs = changeRuns(wordBefore, word, "word").map(({ text, changed }) => ({ text, fg: changed ? fresh : ink }));
    const styledWord = settle === 0 ? theme.fg(token as Parameters<Theme["fg"]>[0], word) : (tuiPaintRuns(runs, theme) ?? theme.style(word, { fg: fresh }));
    const elapsed = formatRunningDuration(Math.max(0, now - phaseAt));
    return `${wave} ${styledWord}${elapsed ? ` ${theme.fg("dim", elapsed)}` : ""}`;
  };

  /** Put the working status on pi's border, or give pi its own spinner and message back. */
  const updateBorder = (now: number) => {
    const text = borderLine(now);
    if (text === undefined) {
      if (borderText !== undefined) {
        ui?.setWorkingIndicator();
        borderText = undefined;
        borderWord = wordBefore = undefined;
        plainText = undefined;
        ui?.setWorkingMessage(planStepText);
      }
      if (planStepText !== plainText) ui?.setWorkingMessage(planStepText);
      plainText = planStepText;
      return;
    }
    if (borderText === undefined) ui?.setWorkingIndicator({ frames: [] });
    if (text !== borderText) ui?.setWorkingMessage(text);
    borderText = text;
  };

  /** Whether the line has a row: waiting and a stopped turn; the other states are on the border. */
  const rowShown = () => shouldDrawPhase(currentPhase, phaseSettings.style) && (currentPhase === "waiting" || currentPhase === "aborted");
  const onBorder = () => phaseSettings.style !== "off" && turnActive && borderState(currentPhase, planStepText) !== undefined;

  const renderLine = (width: number, rawTheme: Theme): string[] => {
    if (!rowShown() || (currentPhase !== "waiting" && currentPhase !== "aborted")) return [];
    const theme = rowTheme(rawTheme);
    const now = Date.now();
    const since = Math.max(0, now - phaseAt);
    const style = phaseSettings.style;
    const vis = phaseVisual(currentPhase, style, now);

    if (currentPhase === "waiting") {
      const emph = emphasisColor(theme);
      // A new reason while waiting: through tui, only its changed characters ease in, from emphasis to
      // dim, and the line does not appear again. Without tui a new reason starts the appear again, as before.
      const fresh = blend(theme.colors.dim, emph, settleLevel(now - reasonAt, PHASE_SETTLE_MS) / SETTLE_STEPS);
      const easedReason =
        reasonBefore !== undefined && waitingReason
          ? tuiPaintRuns(
              changeRuns(`· ${reasonBefore}`, `· ${waitingReason}`, "character").map(({ text, changed }) => ({ text, fg: changed ? fresh : theme.colors.dim })),
              theme,
            )
          : undefined;
      // Card #11: smooth appear from dim to emphasisColor (white), then settle to resting warning/text.
      const prog = waitingAppearProgress(now - (easedReason === undefined ? reasonAt : phaseAt));
      // The ekg: a still trace in the warning colour that a light sweeps; it rises and settles with the title.
      const markColor = (lit: number): Color => {
        const resting = blend(theme.colors.dim, theme.colors.warning, 0.35 + 0.65 * lit, "srgb");
        return prog.stage === "rise" ? blend(theme.colors.dim, emph, prog.amount, "srgb") : prog.stage === "settle" ? blend(resting, emph, prog.amount) : resting;
      };
      const mark = stateGlyphs(EKG, now / 1000).map(({ glyph, level: lit }) => theme.style(glyph, { fg: markColor(lit) })).join("");
      const titleColor =
        prog.stage === "rise"
          ? blend(theme.colors.dim, emph, prog.amount, "srgb")
          : prog.stage === "settle"
            ? blend(theme.colors.warning, emph, prog.amount)
            : theme.colors.warning;
      const reasonColor =
        prog.stage === "rise"
          ? blend(theme.colors.borderMuted, theme.colors.dim, prog.amount, "srgb")
          : theme.colors.dim;
      const reasonPart = easedReason !== undefined ? ` ${easedReason}` : waitingReason ? ` ${theme.style(`· ${waitingReason}`, { fg: reasonColor })}` : "";
      const line = ` ${mark} ${theme.style(vis.label, { fg: titleColor, bold: true })}${reasonPart}`;
      return [truncateToWidth(line, width, "…")];
    }

    {
      // Card #13 + 0 Change #16: ■ Stopped by user · Ns rises from borderMuted to dim over 300 ms, warning mark cools to dim.
      const level = settleLevel(since, ABORT_SETTLE_MS);
      const t = level / SETTLE_STEPS;
      const markCol = t > 0 ? blend(theme.colors.dim, theme.colors.warning, t, "srgb") : theme.colors.dim;
      const textCol = t > 0 ? blend(theme.colors.borderMuted, theme.colors.dim, 1 - t, "srgb") : theme.colors.dim;
      const dur = abortedDurationMs !== undefined ? ` · ${formatDuration(abortedDurationMs)}` : "";
      const line = ` ${theme.style(vis.glyph, { fg: markCol })} ${theme.style(vis.label, { fg: textCol })}${theme.fg("dim", dur)}`;
      return [truncateToWidth(line, width, "…")];
    }
  };

  const widget = (theme: Theme): Component => ({
    render: (width) => renderLine(width, theme),
    invalidate() {},
  });

  const sync = () => {
    const shown = rowShown();
    updateBorder(Date.now());
    if (shown && !requestRender) {
      ui?.setWidget(WIDGET, (tui, theme) => {
        requestRender = () => tui.requestRender();
        return widget(theme);
      });
    } else if (!shown && requestRender) {
      ui?.setWidget(WIDGET, undefined);
      requestRender = undefined;
    }
    requestRender?.();
    if (!(shown && requestRender) && !onBorder()) {
      stopFrames(owner);
      return;
    }
    // The row and the border status draw on the shared clock; the border changes only when its text does.
    runFrames(owner, (now) => {
      requestRender?.();
      updateBorder(now);
      if (currentPhase === "aborted" && now - phaseAt > ABORT_SETTLE_MS + FRAME_MS) return false;
      return rowShown() || onBorder();
    });
  };
  planStepChanged = sync;

  const setPhase = (next: AgentPhase, reason = "") => {
    if (currentPhase === next && reason === waitingReason) return;
    const now = Date.now();
    if (next === "waiting" && currentPhase === "waiting") {
      reasonBefore = waitingReason;
    } else {
      if (next === "waiting") priorPhase = currentPhase;
      reasonBefore = undefined;
      currentPhase = next;
      phaseAt = now;
    }
    reasonAt = now;
    waitingReason = reason;
    sync();
  };

  const restoreAfterWaiting = () => {
    setPhase(turnActive && priorPhase !== "waiting" ? priorPhase : "idle");
  };

  const stopSubagentListener = pi.events.on("durable-subagents:activity", (data) => {
    const asking = Number((data as { asking?: unknown } | null)?.asking ?? 0) > 0;
    if (asking && !subagentAsking) {
      subagentAsking = true;
      setPhase("waiting", "subagent asked a question");
    } else if (!asking && subagentAsking) {
      subagentAsking = false;
      if (currentPhase === "waiting") restoreAfterWaiting();
    }
  });

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    loadPhaseSettings();
    runningTools.clear();
    // pi starts a session with its own spinner and message.
    borderText = plainText = borderWord = wordBefore = undefined;
    turnActive = false;
    priorPhase = "idle";
    currentPhase = "idle";
    sync();
  });
  pi.on("session_tree", () => {
    runningTools.clear();
    turnActive = false;
    priorPhase = "idle";
    currentPhase = "idle";
    sync();
  });
  pi.on("session_shutdown", () => {
    stopSubagentListener();
    stopFrames(owner);
    runningTools.clear();
    turnActive = false;
    updateBorder(Date.now());
    planStepChanged = undefined;
    currentPhase = "idle";
    priorPhase = "idle";
    waitingReason = "";
    subagentAsking = false;
    ui?.setWidget(WIDGET, undefined);
    ui = undefined;
    requestRender = undefined;
  });
  pi.on("input", () => {
    if (currentPhase === "aborted") setPhase("idle");
  });
  pi.on("agent_start", () => {
    turnActive = true;
    turnStartedAt = Date.now();
    abortedDurationMs = undefined;
    if (currentPhase === "waiting") {
      priorPhase = "thinking";
      return;
    }
    setPhase("thinking");
  });
  pi.on("message_update", (event) => {
    const next = phaseFromStreamEvent((event as { assistantMessageEvent?: { type?: unknown } }).assistantMessageEvent?.type);
    if (!next) return;
    if (currentPhase === "waiting") {
      if (turnActive) priorPhase = next;
      return;
    }
    setPhase(next);
  });
  pi.on("tool_execution_start", (event) => {
    const call = event as { toolCallId?: string; toolName?: string; args?: Record<string, unknown>; parentToolCallId?: string };
    if (call.toolCallId && !call.parentToolCallId) runningTools.set(call.toolCallId, toolWave(call.toolName ?? "", call.args));
    if (currentPhase === "waiting") {
      if (turnActive) priorPhase = "tools";
      return;
    }
    setPhase("tools");
  });
  pi.on("tool_execution_end", (event) => {
    runningTools.delete((event as { toolCallId?: string }).toolCallId ?? "");
  });
  pi.on("ui_prompt_start", (event) => {
    const info = event as { title?: string; kind?: string };
    setPhase("waiting", info.title?.trim() || info.kind || "prompt");
  });
  pi.on("ui_prompt_end", () => {
    if (currentPhase === "waiting" && !subagentAsking) {
      restoreAfterWaiting();
    }
  });
  pi.on("agent_settled", (event) => {
    runningTools.clear();
    turnActive = false;
    updateBorder(Date.now());
    if ((event as { aborted?: boolean }).aborted) {
      abortedDurationMs = turnStartedAt > 0 ? Date.now() - turnStartedAt : undefined;
      if (subagentAsking) {
        priorPhase = "idle";
      } else {
        setPhase("aborted");
      }
    } else if (subagentAsking || currentPhase === "waiting") {
      priorPhase = "idle";
    } else {
      setPhase("idle");
    }
  });
}
