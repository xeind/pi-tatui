// What the agent is doing. Thinking, writing, running tools and a plan step go on pi's working status,
// which pi-spark draws on the editor border: a 6-cell wave, the word and the timer, each state in its
// own colour, in place of pi's spinner and "Working". Waiting for you (#11) and a stopped turn (#13)
// keep a row above the editor, since pi shows no working status then.
import type { ExtensionAPI, ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Color, Component } from "@earendil-works/pi-tui";
import { singleLine } from "./control-codes.ts";
import { pluginEnabled } from "./plugins.ts";
import { setRunState } from "./title-state.ts";
import { settingsText } from "./themes.ts";
import { blend, emphasisColor, rowTheme, tuiPaintRuns, waveCellsText, waveInks, writesOwnColour } from "./drawing.ts";
import { type Fade, fadeColour, fadeToward } from "./colour-fade.ts";
import { waveLevel } from "./wave-colour.ts";
import { SETTLE_STEPS, formatDuration, formatRunningDuration, settleLevel } from "./format.ts";
import { EKG, stateGlyphs } from "./state-waves.ts";
import { FRAME_MS, loopMs, runFrames, stopFrames } from "./frame-clock.ts";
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
  stateWaveToken,
  stateWave,
  phaseFromStreamEvent,
  phaseVisual,
  shouldDrawPhase,
  waitingAppearProgress,
} from "./phase-format.ts";

const WIDGET = "phase-line";

/** Two wave ramps mixed level by level. */
const mixRamps = (from: Color[], to: Color[], amount: number): Color[] => to.map((color, level) => blend(from[level] ?? color, color, amount));

const SUBAGENT_QUESTION = "subagent asked a question";

let phaseSettings: PhaseSettings = { ...DEFAULT_PHASE_SETTINGS };
let currentPhase: AgentPhase = "idle";
/** Whether the phaseLine plugin draws; with it off the phase is still followed for the title (title-state.ts). */
let draws = true;
/** The plan step that takes the phase word's place on the border (plan-steps.ts), with its place in the plan. */
let planStepText: string | undefined;
let planStepChanged: (() => void) | undefined;

/** True while the phase shows, on its row or on the border. */
export function phaseLineShown(): boolean {
  return draws && shouldDrawPhase(currentPhase, phaseSettings.style);
}

/** Set the plan step the working status shows; undefined gives the phase word back. This line owns the working message. */
export function setPlanStepText(text: string | undefined): void {
  planStepText = text;
  planStepChanged?.();
}

/** Read `{ "phase": ... }` from pi-tatui.json. Call at session_start from index.ts. */
export function loadPhaseSettings(): string[] {
  phaseSettings = { ...DEFAULT_PHASE_SETTINGS };
  const text = settingsText();
  if (text === undefined) return [];
  const { phase, problems } = parsePhaseSettings(text);
  phaseSettings = phase;
  return problems;
}

export function applyPhaseSettings(settings: PhaseSettings): void {
  phaseSettings = settings;
}

export function registerPhaseLine(pi: ExtensionAPI): void {
  draws = pluginEnabled("phaseLine");
  if (!draws && !pluginEnabled("titleState")) return;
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
  /** The title of pi's open prompt; pi reports one at a time. */
  let openPrompt: string | undefined;
  /** The reason shown before the last change of reason while waiting; undefined when none. */
  let reasonBefore: string | undefined;
  let reasonAt = 0;
  /** The working message this line set, or undefined while pi's own spinner and message show. */
  let borderText: string | undefined;
  /** The message given to pi while it keeps its own spinner (the "off" style): the plan step, or pi's default. */
  let plainText: string | undefined;
  /** The state word on the border, the one before it, and when it changed: its changed words ease in. */
  let borderWord: string | undefined;
  let wordBefore: string | undefined;
  let wordAt = 0;
  /** The state colour of the border's word and of its wave's ramp, each fading to the next state's. */
  let inkFade: Fade<Color> | undefined;
  let rampFade: Fade<Color[]> | undefined;
  /** Whether pi writes the word's colour as its own code; the terminal's default text and a faint grey are guesses. */
  let inkExact = false;

  /** The working status for now: wave, word and timer; empty while waiting; undefined to leave pi's own. */
  const borderLine = (now: number): string | undefined => {
    if (!ui || !turnActive || phaseSettings.style === "off") return undefined;
    const state = borderState(currentPhase, planStepText);
    if (!state) return "";
    const theme = rowTheme(ui.theme, "phase");
    const level = pi.getThinkingLevel();
    const token = stateToken(state, level);
    const target = (theme.colors as Record<string, Color | undefined>)[token];
    if (!target) return undefined;
    // A guessed colour is never mixed: to or from one, the word takes its colour at once, as the wave does.
    const exact = writesOwnColour(theme, token as ThemeColor);
    inkFade = fadeToward(exact && inkExact ? inkFade : undefined, target, now, blend);
    inkExact = exact;
    const ink = fadeColour(inkFade, now, blend);
    const waveIn = stateWaveToken(state, level) as ThemeColor;
    const ramp = waveInks(theme, waveIn);
    // A token pi does not write as its colour has no ramp to fade: the wave takes it at once.
    rampFade = ramp ? fadeToward(rampFade, ramp, now, mixRamps) : undefined;
    const cells = stateGlyphs(stateWave(state, level), loopMs(now) / 1000).map(({ glyph, level: lit }) => ({ glyph, crest: lit }));
    const wave = waveCellsText(cells, theme, waveIn, rampFade && fadeColour(rampFade, now, mixRamps));
    const word = state === "plan" ? (planStepText ?? "") : phaseVisual(state).label;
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
    const styledWord = settle === 0 && ink === target ? theme.fg(token as Parameters<Theme["fg"]>[0], word) : (tuiPaintRuns(runs, theme) ?? theme.style(word, { fg: settle === 0 ? ink : fresh }));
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
        inkFade = rampFade = undefined;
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
    const theme = rowTheme(rawTheme, "phase");
    const now = Date.now();
    const since = Math.max(0, now - phaseAt);
    const vis = phaseVisual(currentPhase);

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
      // The ekg: a still trace in the warning colour's ramp, lit by a sweeping light; it rises and
      // settles with the title, then rests in the ramp (or in warning as the theme writes it).
      const ekg = stateGlyphs(EKG, loopMs(now) / 1000).map(({ glyph, level: lit }) => ({ glyph, crest: lit }));
      const inks = waveInks(theme, "warning");
      const markColor = (lit: number): Color => {
        const resting = inks?.[waveLevel(lit)] ?? theme.colors.warning;
        return prog.stage === "rise" ? blend(theme.colors.dim, emph, prog.amount, "srgb") : blend(resting, emph, prog.amount);
      };
      const mark =
        prog.stage === "rest" ? waveCellsText(ekg, theme, "warning") : ekg.map(({ glyph, crest }) => theme.style(glyph, { fg: markColor(crest) })).join("");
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
    setRunState(currentPhase === "waiting" ? "asking" : turnActive ? "working" : "yours");
    if (!draws) return;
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

  /** Show the reason to wait that is still open, else go back to what the agent was doing. */
  const restoreAfterWaiting = () => {
    const open = openPrompt ?? (subagentAsking ? SUBAGENT_QUESTION : undefined);
    if (open !== undefined) setPhase("waiting", open);
    else setPhase(turnActive && priorPhase !== "waiting" ? priorPhase : "idle");
  };

  const stopSubagentListener = pi.events.on("durable-subagents:activity", (data) => {
    const asking = Number((data as { asking?: unknown } | null)?.asking ?? 0) > 0;
    if (asking && !subagentAsking) {
      subagentAsking = true;
      setPhase("waiting", SUBAGENT_QUESTION);
    } else if (!asking && subagentAsking) {
      subagentAsking = false;
      if (currentPhase === "waiting") restoreAfterWaiting();
    }
  });

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    loadPhaseSettings();
    // pi starts a session with its own spinner and message.
    borderText = plainText = borderWord = wordBefore = undefined;
    inkFade = rampFade = undefined;
    turnActive = false;
    priorPhase = "idle";
    currentPhase = "idle";
    sync();
  });
  pi.on("session_tree", () => {
    turnActive = false;
    priorPhase = "idle";
    currentPhase = "idle";
    sync();
    // A subagent goes on asking through /tree.
    if (subagentAsking) restoreAfterWaiting();
  });
  pi.on("session_shutdown", () => {
    stopSubagentListener();
    stopFrames(owner);
    turnActive = false;
    if (draws) updateBorder(Date.now());
    planStepChanged = undefined;
    currentPhase = "idle";
    priorPhase = "idle";
    waitingReason = "";
    subagentAsking = false;
    openPrompt = undefined;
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
  pi.on("tool_execution_start", () => {
    if (currentPhase === "waiting") {
      if (turnActive) priorPhase = "tools";
      return;
    }
    setPhase("tools");
  });
  pi.on("ui_prompt_start", (event) => {
    const info = event as { title?: string; kind?: string };
    openPrompt = singleLine(info.title ?? "").trim() || info.kind || "prompt";
    setPhase("waiting", openPrompt);
  });
  pi.on("ui_prompt_end", () => {
    openPrompt = undefined;
    if (currentPhase === "waiting") restoreAfterWaiting();
  });
  pi.on("agent_settled", (event) => {
    turnActive = false;
    if (draws) updateBorder(Date.now());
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
