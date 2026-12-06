// Activity line widget above the editor for Foot picks #11 (Waiting-for-you),
// #12 (Streaming phase with coloured glyphs), #15 (Calm single-line phase rail), and #13 (Aborted turn).
// Leaves pi-spark's footer, editor, and working rule untouched (Rule 8).
import { existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { COLOR_SETTINGS_PATH, blend, emphasisColor, rowTheme, tuiPaintRuns } from "./drawing.ts";
import { SETTLE_STEPS, formatDuration, formatRunningDuration, settleLevel } from "./format.ts";
import { breathingGlyphs, thinkingWave } from "./breathing-waves.ts";
import { waveGlyphs } from "./wave-format.ts";
import { FRAME_MS, runFrames, stopFrames } from "./frame-clock.ts";
import {
  ABORT_SETTLE_MS,
  type AgentPhase,
  DEFAULT_PHASE_SETTINGS,
  PHASE_SETTLE_MS,
  type PhaseSettings,
  WAITING_RISE_MS,
  WAITING_SETTLE_MS,
  changeRuns,
  parsePhaseSettings,
  toolWave,
  phaseFromStreamEvent,
  phaseVisual,
  shouldDrawPhase,
  waitingAppearProgress,
} from "./phase-format.ts";

const WIDGET = "phase-line";
const RAIL_WIDTH = 48;
/** Below this many columns the thinking strip takes 8 cells, not 10. */
const STRIP_NARROW_WIDTH = 56;

let phaseSettings: PhaseSettings = { ...DEFAULT_PHASE_SETTINGS };
let currentPhase: AgentPhase = "idle";

/** True only while the "phase-line" widget actually draws a line. */
export function phaseLineShown(): boolean {
  return shouldDrawPhase(currentPhase, phaseSettings.style);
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
  /** The label shown before the last phase change; undefined after idle. Its still words keep still. */
  let labelBefore: string | undefined;
  /** The reason shown before the last change of reason while waiting; undefined when none. */
  let reasonBefore: string | undefined;
  let reasonAt = 0;
  /** Running top-level tool calls by id, oldest first, with the wave each one's row draws. */
  const runningTools = new Map<string, ReturnType<typeof toolWave>>();

  const renderLine = (width: number, rawTheme: Theme): string[] => {
    if (!shouldDrawPhase(currentPhase, phaseSettings.style) || currentPhase === "idle") return [];
    const theme = rowTheme(rawTheme);
    const now = Date.now();
    const since = Math.max(0, now - phaseAt);
    const style = phaseSettings.style;
    const vis = phaseVisual(currentPhase, style, now);
    const glyphBase = theme.colors[vis.color];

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
      const pulse = (Math.sin((now / 1_800) * 2 * Math.PI) + 1) / 2;
      const restingMark = blend(theme.colors.border, theme.colors.warning, 0.45 + 0.55 * pulse, "srgb");
      const markColor =
        prog.stage === "rise"
          ? blend(theme.colors.dim, emph, prog.amount, "srgb")
          : prog.stage === "settle"
            ? blend(restingMark, emph, prog.amount)
            : restingMark;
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
      const line = ` ${theme.style(vis.glyph, { fg: markColor })} ${theme.style(vis.label, { fg: titleColor, bold: true })}${reasonPart}`;
      return [truncateToWidth(line, width, "…")];
    }

    if (currentPhase === "aborted") {
      // Card #13 + 0 Change #16: ■ Stopped by user · Ns rises from borderMuted to dim over 300 ms, warning mark cools to dim.
      const level = settleLevel(since, ABORT_SETTLE_MS);
      const t = level / SETTLE_STEPS;
      const markCol = t > 0 ? blend(theme.colors.dim, theme.colors.warning, t, "srgb") : theme.colors.dim;
      const textCol = t > 0 ? blend(theme.colors.borderMuted, theme.colors.dim, 1 - t, "srgb") : theme.colors.dim;
      const dur = abortedDurationMs !== undefined ? ` · ${formatDuration(abortedDurationMs)}` : "";
      const line = ` ${theme.style(vis.glyph, { fg: markCol })} ${theme.style(vis.label, { fg: textCol })}${theme.fg("dim", dur)}`;
      return [truncateToWidth(line, width, "…")];
    }

    // Cards #8 (swap: label only), #12 (glyphs), and #15 (rail): settling label + elapsed timer.
    const level = settleLevel(since, PHASE_SETTLE_MS);
    const labelCol = level > 0 ? blend(theme.colors.text, emphasisColor(theme), level / SETTLE_STEPS) : theme.colors.text;
    const elapsed = formatRunningDuration(since);
    // Through tui only the words that changed ease in, without bold; without tui the whole label does, as before.
    const labelRuns = changeRuns(labelBefore, vis.label, "word").map(({ text, changed }) => ({ text, fg: changed ? labelCol : theme.colors.text }));
    const labelStyled = tuiPaintRuns(labelRuns, theme) ?? theme.style(vis.label, { fg: labelCol, bold: level >= SETTLE_STEPS / 2 });
    // Thinking breathes at the pace of pi's thinking level, in every style. Tools draw the wave of the
    // newest running tool's row, or that breathing strip when its row keeps the default wave.
    const cells = width < STRIP_NARROW_WIDTH ? 8 : 10;
    const wave = currentPhase === "tools" ? [...runningTools.values()].pop() : undefined;
    const strip = currentPhase === "thinking" || currentPhase === "tools" ? thinkingWave(pi.getThinkingLevel()) : undefined;
    const glyphs = wave ? waveGlyphs(wave.shape, cells, now, wave.reverse) : strip && breathingGlyphs(strip, now / 1000, cells);
    const mark = glyphs
      ? glyphs
          .map(({ glyph, crest }) => theme.style(glyph, { fg: blend(theme.colors.dim, theme.colors.accent, 0.35 + 0.65 * crest, "srgb") }))
          .join("")
      : vis.glyph && theme.style(vis.glyph, { fg: glyphBase });
    const left = mark ? ` ${mark} ${labelStyled}` : ` ${labelStyled}`;
    if (style === "rail") {
      const target = Math.min(width - 1, RAIL_WIDTH);
      const gap = Math.max(2, target - visibleWidth(left) - elapsed.length);
      return [truncateToWidth(elapsed ? `${left}${" ".repeat(gap)}${theme.fg("dim", elapsed)}` : left, width, "…")];
    }
    const line = elapsed ? `${left}  ${theme.fg("dim", elapsed)}` : left;
    return [truncateToWidth(line, width, "…")];
  };

  const widget = (theme: Theme): Component => ({
    render: (width) => renderLine(width, theme),
    invalidate() {},
  });

  const sync = () => {
    const shown = shouldDrawPhase(currentPhase, phaseSettings.style);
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
    if (!shown || !requestRender) {
      stopFrames(owner);
      return;
    }
    runFrames(owner, (now) => {
      requestRender?.();
      if (currentPhase === "aborted" && now - phaseAt > ABORT_SETTLE_MS + FRAME_MS) return false;
      return shouldDrawPhase(currentPhase, phaseSettings.style);
    });
  };

  const setPhase = (next: AgentPhase, reason = "") => {
    if (currentPhase === next && reason === waitingReason) return;
    const now = Date.now();
    if (next === "waiting" && currentPhase === "waiting") {
      reasonBefore = waitingReason;
    } else {
      if (next === "waiting") priorPhase = currentPhase;
      labelBefore = currentPhase === "idle" ? undefined : phaseVisual(currentPhase, phaseSettings.style, now).label;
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
