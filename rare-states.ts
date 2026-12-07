// Rare agent states widget (Group 9 picks):
//   #15 Unified retry and backoff row + #3 Retry attempt slots (rare.retry: "row" | "slots")
//   #16 Inline model and thinking divider (model_select, thinking_level_select)
//   #17 Session tree branch marker (session_tree)
//   #4 Honest context compaction fold (session_before_compact -> session_compact): a notice while it
//      runs; once done, pi's collapsed compaction message is drawn as one line that folds in, then holds still
//   #14 Compaction failed notice (session_compact_failed)
import { existsSync, readFileSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { CompactionSummaryMessageComponent } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { COLOR_SETTINGS_PATH, blend, emphasisColor, rowTheme } from "./compact-tool-rows/drawing.ts";
import { SETTLE_STEPS, formatDuration, runningGlyph, settleLevel } from "./compact-tool-rows/format.ts";
import { FRAME_MS, runFrames, stopFrames } from "./compact-tool-rows/frame-clock.ts";
import {
  COMPACTION_FOLD_MS,
  DEFAULT_RARE_SETTINGS,
  type RareSettings,
  WIPE_DURATION_MS,
  brailleWipeCells,
  compactionFoldStrip,
  compactionLine,
  dividerRule,
  formatAttempt,
  formatTokens,
  parseMaxRetries,
  parseRareSettings,
  parseRetryAfterMs,
  retrySlots,
} from "./compact-tool-rows/rare-format.ts";

const WIDGET = "rare-states";
const FOLD_WIDGET = "rare-states-fold";
/** Pi's own render of a compaction message, kept on its prototype so a reload wraps it once. */
const COMPACTION_ORIGINAL = Symbol.for("rare-states:compaction-render");
/** Pi's own mouse handler of a compaction message, kept the same way. */
const COMPACTION_MOUSE_ORIGINAL = Symbol.for("rare-states:compaction-mouse");
const NOTICE_SETTLE_MS = 300;
const NOTICE_HOLD_MS = 5_000;
/** The transcript entry of a model or thinking switch, drawn by an entry renderer and never sent to the model. */
const MODEL_ENTRY = "rare-states:model";
/** /model fires thinking_level_select, then model_select; one switch waits this long to become one entry. */
const SWITCH_SETTLE_MS = 50;

type RareState =
  | { kind: "none" }
  | { kind: "retry"; status: number; attempt: number; maxRetries: number | undefined; retryAt: number | undefined; since: number }
  | { kind: "compacting"; tokensBefore: number | undefined; reason: string; since: number }
  | { kind: "turn-retry"; since: number }
  | { kind: "compaction-failed"; detail: string; since: number }
  | { kind: "branch-marker"; label: string; since: number };

let rareSettings: RareSettings = { ...DEFAULT_RARE_SETTINGS };

/** Read `{ "rare": ... }` from compact-tool-rows.json. */
export function loadRareSettings(): string[] {
  rareSettings = { ...DEFAULT_RARE_SETTINGS };
  if (!existsSync(COLOR_SETTINGS_PATH)) return [];
  const { rare, problems } = parseRareSettings(readFileSync(COLOR_SETTINGS_PATH, "utf8"));
  rareSettings = rare;
  return problems;
}

function readMaxRetries(): number | undefined {
  const path = `${getAgentDir()}/settings.json`;
  if (!existsSync(path)) return undefined;
  try {
    return parseMaxRetries(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** A marker rule; its label is revealed by a braille edge for WIPE_DURATION_MS after `sinceMs`, then still. */
function markerLine(kind: "model" | "branch", label: string, sinceMs: number, width: number, theme: Theme): string {
  const branch = kind === "branch";
  const rule = dividerRule(label, Math.max(20, width - 2), branch ? "├───" : "────");
  const base = branch ? theme.colors.accent : theme.colors.dim;
  const leadStyled = branch ? theme.fg("accent", "├─") + theme.fg("border", "──") : theme.fg("border", rule.left);
  const wipe = brailleWipeCells(rule.label, sinceMs);
  const labelStyled = wipe.done
    ? theme.style(rule.label, { fg: base })
    : theme.style(wipe.revealed, { fg: base }) +
      theme.style(wipe.edge, { fg: emphasisColor(theme), bold: true }) +
      theme.style(wipe.hidden, { fg: theme.colors.border });
  return truncateToWidth(` ${leadStyled}${labelStyled}${theme.fg("border", rule.right)}`, width, "…");
}

export default function (pi: ExtensionAPI) {
  const owner = {};
  let ui: ExtensionContext["ui"] | undefined;
  let requestRender: (() => void) | undefined;
  let dismissTimer: ReturnType<typeof setTimeout> | undefined;
  let state: RareState = { kind: "none" };
  let activeCompaction: { tokensBefore: number | undefined; reason: string; since: number } | undefined;
  let maxRetries: number | undefined = readMaxRetries();
  let currentModel = "";
  let currentThinking = "";
  let retryAttempt = 0;
  const foldOwner = {};
  let redraw: (() => void) | undefined;
  /** The after count and end time of each compaction this pi process saw, by its before count. */
  const compactions = new Map<number, { tokensAfter: number | undefined; at: number }>();

  // Pi draws a collapsed compaction as a padded box ("[compaction] Compacted from 42k tokens") and has
  // no hook for it, so its render is wrapped: collapsed, it is one line, "─── ✓ 42k → 11k tok ───",
  // whose sides close in from the edges for COMPACTION_FOLD_MS after the compaction, then hold still.
  // Expanded (ctrl+o), pi draws the summary as before.
  type CompactionView = { expanded?: boolean; message?: { tokensBefore?: number } };
  type Render = (this: CompactionView, width: number) => string[];
  const compactionPrototype = CompactionSummaryMessageComponent?.prototype as unknown as Record<PropertyKey, unknown> | undefined;
  const compactionOriginal = (compactionPrototype?.[COMPACTION_ORIGINAL] ?? compactionPrototype?.render) as Render | undefined;
  const compactionWrapper: Render = function (width) {
    const rawTheme = ui?.theme;
    if (!rawTheme || this.expanded || !compactionOriginal) return (compactionOriginal as Render).call(this, width);
    const theme = rowTheme(rawTheme);
    const before = this.message?.tokensBefore;
    const seen = before !== undefined ? compactions.get(before) : undefined;
    const { label, side } = compactionLine(before, seen?.tokensAfter, seen ? Date.now() - seen.at : Infinity, width);
    const [mark, ...rest] = [...label];
    const rule = theme.fg("border", "─".repeat(side));
    const lead = " ".repeat(Math.max(0, Math.floor((width - 2 * side - label.length - 2) / 2)));
    return [truncateToWidth(`${lead}${rule} ${theme.fg("success", mark)}${theme.fg("dim", rest.join(""))} ${rule}`, width, "…")];
  };
  if (compactionPrototype && compactionOriginal) {
    compactionPrototype[COMPACTION_ORIGINAL] = compactionOriginal;
    compactionPrototype.render = compactionWrapper;
  }
  // Pi's box opens on a click through a child laid out under its padding; the one line has no such child,
  // so while it is collapsed a left click on it opens the summary here, as pi's own click does.
  type MouseEvent = { type?: string; button?: string };
  type HandleMouse = (this: CompactionView & { setExpanded?: (expanded: boolean) => void }, event: MouseEvent) => unknown;
  const mouseOriginal = (compactionPrototype?.[COMPACTION_MOUSE_ORIGINAL] ?? compactionPrototype?.handleMouse) as HandleMouse | undefined;
  const mouseWrapper: HandleMouse = function (event) {
    if (this.expanded || !ui?.theme || event.type !== "click" || event.button !== "left") return mouseOriginal?.call(this, event);
    this.setExpanded?.(true);
    return { handled: true };
  };
  if (compactionPrototype && mouseOriginal) {
    compactionPrototype[COMPACTION_MOUSE_ORIGINAL] = mouseOriginal;
    compactionPrototype.handleMouse = mouseWrapper;
  }

  const clearDismiss = () => {
    clearTimeout(dismissTimer);
    dismissTimer = undefined;
  };

  const renderLines = (width: number, rawTheme: Theme): string[] => {
    if (state.kind === "none") return [];
    const theme = rowTheme(rawTheme);
    const now = Date.now();
    const since = Math.max(0, now - state.since);
    const level = settleLevel(since, NOTICE_SETTLE_MS);
    const glow = level / SETTLE_STEPS;

    if (state.kind === "retry") {
      const att = formatAttempt(state.attempt, state.maxRetries);
      const remMs = state.retryAt !== undefined ? Math.max(0, state.retryAt - now) : undefined;
      const waitingRetry = remMs !== undefined && remMs > 0;
      if (rareSettings.retry === "slots") {
        const slots = retrySlots(state.attempt, state.maxRetries)
          .map((slot) =>
            slot === "failed"
              ? theme.fg("error", "✗")
              : slot === "active"
                ? theme.fg(waitingRetry ? "warning" : "accent", runningGlyph(now, 0))
                : theme.fg("border", "○"),
          )
          .join(" ");
        const attText = theme.style(att, { fg: glow > 0 ? blend(theme.colors.text, emphasisColor(theme), glow) : theme.colors.text, bold: glow > 0.3 });
        const remPart = waitingRetry ? ` · retry in ${(remMs / 1000).toFixed(1)}s` : "";
        return [truncateToWidth(` ${slots}  ${theme.fg("dim", "attempt")} ${attText} ${theme.fg("dim", `· ${state.status}${remPart}`)}`, width, "…")];
      }
      // Unified row (#15):
      if (waitingRetry) {
        const totalWait = Math.max(1000, state.retryAt! - state.since);
        const cool = blend(theme.colors.dim, theme.colors.warning, Math.min(1, remMs / totalWait), "srgb");
        return [
          truncateToWidth(
            ` ${theme.fg("warning", "○")} ${theme.style(String(state.status), { fg: theme.colors.warning, bold: true })} ${theme.fg("dim", `· attempt ${att} ·`)} ${theme.style(`retry in ${(remMs / 1000).toFixed(1)}s`, { fg: cool })}`,
            width,
            "…",
          ),
        ];
      }
      const retryingCol = glow > 0 ? blend(theme.colors.accent, emphasisColor(theme), glow) : theme.colors.accent;
      return [
        truncateToWidth(
          ` ${theme.fg("accent", runningGlyph(now, 0))} ${theme.style(`Retrying ${att}`, { fg: retryingCol, bold: true })} ${theme.fg("dim", `· ${state.status}`)}`,
          width,
          "…",
        ),
      ];
    }

    if (state.kind === "compacting") {
      const strip = compactionFoldStrip(since);
      const before = formatTokens(state.tokensBefore);
      const tail = [before ? `${before} tokens` : "", formatDuration(since)].filter(Boolean).join(" · ");
      // The context filled mid-turn: the row names that cause, as the turn stopped for it.
      const head =
        state.reason === "overflow"
          ? `${theme.fg("warning", "▲")} ${theme.fg("warning", "Context full")} ${theme.fg("dim", "·")} ${theme.fg("text", "compacting")}`
          : `${theme.fg("accent", runningGlyph(now, 0))} ${theme.fg("text", "Compacting")}`;
      return [
        truncateToWidth(
          ` ${head}  ${theme.fg("accent", strip)}  ${theme.fg("dim", tail)}`,
          width,
          "…",
        ),
      ];
    }

    if (state.kind === "turn-retry") {
      return [
        truncateToWidth(
          ` ${theme.fg("accent", runningGlyph(now, 0))} ${theme.fg("warning", "Context full")} ${theme.fg("dim", "·")} ${theme.fg("text", "retrying the turn")}`,
          width,
          "…",
        ),
      ];
    }

    if (state.kind === "compaction-failed") {
      const markCol = glow > 0 ? blend(theme.colors.error, emphasisColor(theme), glow) : theme.colors.error;
      return [
        truncateToWidth(
          ` ${theme.style("✗", { fg: markCol, bold: true })} ${theme.style("Compaction failed", { fg: theme.colors.error, bold: true })} ${theme.fg("dim", `· ${state.detail} · history kept`)}`,
          width,
          "…",
        ),
      ];
    }

    if (state.kind === "branch-marker") return [markerLine("branch", state.label, since, width, theme)];

    return [];
  };

  const widget = (theme: Theme): Component => ({
    render: (width) => renderLines(width, theme),
    invalidate() {},
  });

  const sync = () => {
    clearDismiss();
    const shown = state.kind !== "none";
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
    if (!shown) {
      stopFrames(owner);
      return;
    }
    // G2: auto-dismiss uses one setTimeout; frames stop once the notice's animation finishes (~400 ms).
    if (state.kind === "branch-marker") {
      const waitMs = Math.max(0, NOTICE_HOLD_MS - (Date.now() - state.since));
      dismissTimer = setTimeout(() => {
        dismissTimer = undefined;
        state = activeCompaction ? { kind: "compacting", ...activeCompaction } : { kind: "none" };
        sync();
      }, waitMs);
    }
    const animMs =
      state.kind === "branch-marker"
        ? WIPE_DURATION_MS + FRAME_MS
        : state.kind === "compaction-failed"
          ? NOTICE_SETTLE_MS + FRAME_MS
          : Infinity;
    runFrames(owner, (now) => {
      requestRender?.();
      if (state.kind === "none") return false;
      return now - state.since <= animMs;
    });
  };

  const setState = (next: RareState) => {
    state = next;
    sync();
  };

  // A switch's rule stays in the transcript; its label lands for WIPE_DURATION_MS after the entry is made,
  // so an entry from a reopened session is drawn still.
  const markerOwner = {};
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  pi.registerEntryRenderer<{ label: string }>(MODEL_ENTRY, (entry, _options, theme) => ({
    render: (width) => [markerLine("model", entry.data?.label ?? "", Date.now() - Date.parse(entry.timestamp), width, rowTheme(theme))],
    invalidate() {},
  }));
  const noteSwitch = () => {
    clearTimeout(switchTimer);
    switchTimer = setTimeout(() => {
      switchTimer = undefined;
      const label = currentModel && currentThinking ? `${currentModel} · ${currentThinking}` : currentModel || `thinking ${currentThinking}`;
      pi.appendEntry(MODEL_ENTRY, { label });
      const at = Date.now();
      runFrames(markerOwner, (now) => {
        redraw?.();
        return now - at <= WIPE_DURATION_MS + FRAME_MS;
      });
    }, SWITCH_SETTLE_MS);
  };

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    // Pi gives an extension its redraw function only through a widget, so this one draws nothing.
    ui?.setWidget(FOLD_WIDGET, (tui) => {
      redraw = () => tui.requestRender();
      return { render: () => [], invalidate: () => {} };
    });
    maxRetries = readMaxRetries();
    loadRareSettings();
    retryAttempt = 0;
    activeCompaction = undefined;
    currentModel = ctx.model?.id ?? "";
    currentThinking = ctx.thinkingLevel ?? "";
    setState({ kind: "none" });
  });
  pi.on("session_shutdown", () => {
    stopFrames(owner);
    stopFrames(foldOwner);
    stopFrames(markerOwner);
    clearTimeout(switchTimer);
    ui?.setWidget(FOLD_WIDGET, undefined);
    redraw = undefined;
    // After a reload the newer instance's wrapper is in place; leave it.
    if (compactionPrototype && compactionPrototype.render === compactionWrapper) {
      compactionPrototype.render = compactionPrototype[COMPACTION_ORIGINAL];
      delete compactionPrototype[COMPACTION_ORIGINAL];
    }
    if (compactionPrototype && compactionPrototype.handleMouse === mouseWrapper) {
      compactionPrototype.handleMouse = compactionPrototype[COMPACTION_MOUSE_ORIGINAL];
      delete compactionPrototype[COMPACTION_MOUSE_ORIGINAL];
    }
    clearDismiss();
    state = { kind: "none" };
    activeCompaction = undefined;
    retryAttempt = 0;
    ui?.setWidget(WIDGET, undefined);
    ui = undefined;
    requestRender = undefined;
  });
  pi.on("input", () => {
    if (state.kind === "compaction-failed" || state.kind === "branch-marker") {
      setState(activeCompaction ? { kind: "compacting", ...activeCompaction } : { kind: "none" });
    }
  });
  pi.on("after_provider_response", (event) => {
    const res = event as { status?: number; headers?: Record<string, string> };
    const status = res.status ?? 0;
    if (status === 429 || status >= 500) {
      retryAttempt++;
      const now = Date.now();
      const waitMs = parseRetryAfterMs(res.headers?.["retry-after"], now);
      setState({
        kind: "retry",
        status,
        attempt: retryAttempt,
        maxRetries,
        retryAt: waitMs !== undefined ? now + waitMs : undefined,
        since: now,
      });
    } else if (status > 0 && status < 400) {
      retryAttempt = 0;
      if (state.kind === "retry" || state.kind === "turn-retry") setState({ kind: "none" });
    }
  });
  pi.on("agent_settled", () => {
    retryAttempt = 0;
    if (state.kind === "retry" || state.kind === "turn-retry") setState({ kind: "none" });
  });
  pi.on("session_before_compact", (event) => {
    const info = event as { preparation?: { tokensBefore?: number }; reason?: string };
    activeCompaction = {
      tokensBefore: info.preparation?.tokensBefore,
      reason: info.reason ?? "threshold",
      since: Date.now(),
    };
    setState({ kind: "compacting", ...activeCompaction });
  });
  pi.on("session_compact", (event, ctx) => {
    // The transcript's compaction line says what happened; the notice above the editor goes.
    const entry = (event as { compactionEntry?: { tokensBefore?: number } }).compactionEntry;
    const tokensBefore = entry?.tokensBefore ?? activeCompaction?.tokensBefore;
    activeCompaction = undefined;
    const usage = (ctx as { getContextUsage?: () => { tokens?: number } | undefined }).getContextUsage?.();
    const at = Date.now();
    if (tokensBefore !== undefined) compactions.set(tokensBefore, { tokensAfter: usage?.tokens, at });
    // After an overflow pi runs the stopped turn again; the row says so until the provider answers.
    setState((event as { willRetry?: boolean }).willRetry ? { kind: "turn-retry", since: at } : { kind: "none" });
    runFrames(foldOwner, (now) => {
      redraw?.();
      return now - at <= COMPACTION_FOLD_MS + FRAME_MS;
    });
  });
  pi.on("session_compact_failed", (event) => {
    activeCompaction = undefined;
    const info = event as { errorMessage?: string; aborted?: boolean; reason?: string };
    const detail = info.aborted ? "aborted" : info.errorMessage?.trim() || info.reason || "error";
    setState({ kind: "compaction-failed", detail, since: Date.now() });
  });
  pi.on("model_select", (event) => {
    const model = (event as { model?: { id?: string } }).model?.id ?? "";
    if (!model || model === currentModel) return;
    currentModel = model;
    noteSwitch();
  });
  pi.on("thinking_level_select", (event) => {
    const info = event as { level?: string; thinkingLevel?: string };
    const level = info.level ?? info.thinkingLevel ?? "";
    if (!level || level === currentThinking) return;
    currentThinking = level;
    noteSwitch();
  });
  pi.on("session_tree", () => {
    setState({ kind: "branch-marker", label: "branched session tree", since: Date.now() });
  });
}
