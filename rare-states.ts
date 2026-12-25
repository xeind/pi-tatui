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
import { blend, emphasisColor, rowTheme } from "./compact-tool-rows/drawing.ts";
import { withoutControlCodes } from "./compact-tool-rows/control-codes.ts";
import { settingsText } from "./compact-tool-rows/themes.ts";
import { patchMethod } from "./compact-tool-rows/pi-patches.ts";
import { SETTLE_STEPS, formatDuration, runningGlyph, settleLevel } from "./compact-tool-rows/format.ts";
import { FRAME_MS, historyIsStill, runFrames, stopFrames } from "./compact-tool-rows/frame-clock.ts";
import {
  COMPACTION_FOLD_MS,
  DEFAULT_RARE_SETTINGS,
  type RareSettings,
  type RetryDelays,
  WIPE_DURATION_MS,
  brailleWipeCells,
  branchLabel,
  compactionFoldStrip,
  compactionLine,
  dividerRule,
  formatAttempt,
  formatTokens,
  parseMaxRetries,
  parseRareSettings,
  parseRetryAfterMs,
  parseRetryDelays,
  retryDelayMs,
  retrySlots,
} from "./compact-tool-rows/rare-format.ts";

const WIDGET = "rare-states";
const FOLD_WIDGET = "rare-states-fold";
/** Pi's own render of a compaction message, kept on its prototype so a reload wraps it once. */
const COMPACTION_ORIGINAL = Symbol.for("rare-states:compaction-render");
/** Pi's own mouse handler of a compaction message, kept the same way. */
const COMPACTION_MOUSE_ORIGINAL = Symbol.for("rare-states:compaction-mouse");
const NOTICE_SETTLE_MS = 280;
/** The transcript entries of a model or thinking switch and of a move in the session tree, drawn by entry
 *  renderers and never sent to the model. */
const MODEL_ENTRY = "rare-states:model";
const BRANCH_ENTRY = "rare-states:branch";
const FAILED_ENTRY = "rare-states:compaction-failed";
/** /model fires thinking_level_select, then model_select; one switch waits this long to become one entry. */
const SWITCH_SETTLE_MS = 50;

type RareState =
  | { kind: "none" }
  | { kind: "retry"; status: number; attempt: number; maxRetries: number | undefined; retryAt: number | undefined; since: number }
  | { kind: "compacting"; tokensBefore: number | undefined; reason: string; since: number }
  | { kind: "turn-retry"; since: number };

let rareSettings: RareSettings = { ...DEFAULT_RARE_SETTINGS };

/** Read `{ "rare": ... }` from pi-tatui.json. */
export function loadRareSettings(): string[] {
  rareSettings = { ...DEFAULT_RARE_SETTINGS };
  const text = settingsText();
  if (text === undefined) return [];
  const { rare, problems } = parseRareSettings(text);
  rareSettings = rare;
  return problems;
}

function readRetrySettings(): { maxRetries: number | undefined; delays: RetryDelays } {
  const path = `${getAgentDir()}/settings.json`;
  let text = "{}";
  try {
    if (existsSync(path)) text = readFileSync(path, "utf8");
  } catch {
    // An unreadable settings.json: pi runs on its defaults too.
  }
  return { maxRetries: parseMaxRetries(text), delays: parseRetryDelays(text) };
}

/** A marker rule; its label is revealed by a braille edge for WIPE_DURATION_MS after `sinceMs`, then still. */
// The last cell stays blank: pi's full screen draws its scrollbar there.
function markerLine(kind: "model" | "branch" | "failed", label: string, sinceMs: number, fullWidth: number, theme: Theme): string {
  const width = fullWidth - 1;
  if (kind === "failed") {
    const glow = settleLevel(sinceMs, NOTICE_SETTLE_MS) / SETTLE_STEPS;
    const markCol = glow > 0 ? blend(theme.colors.error, emphasisColor(theme), glow) : theme.colors.error;
    const head = `${theme.style("✗", { fg: markCol, bold: true })} ${theme.style("Compaction failed", { fg: theme.colors.error, bold: true })}`;
    return truncateToWidth(` ${head} ${theme.fg("dim", `· ${label} · history kept`)}`, width, "…");
  }
  const branch = kind === "branch";
  const rule = dividerRule(label, width - 1, branch ? "├───" : "────");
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
  let state: RareState = { kind: "none" };
  let activeCompaction: { tokensBefore: number | undefined; reason: string; since: number } | undefined;
  let retrySettings = readRetrySettings();
  let currentModel = "";
  let currentThinking = "";
  let retryAttempt = 0;
  const foldOwner = {};
  let redraw: (() => void) | undefined;
  /** The after count and end time of each compaction this pi process saw, by its before count. */
  const compactions = new Map<number, { tokensAfter: number | undefined; at: number }>();
  /** The compaction whose after count pi does not have yet: it counts the context at the next answer. */
  let uncounted: { tokensAfter: number | undefined; at: number } | undefined;

  // Pi draws a collapsed compaction as a padded box ("[compaction] Compacted from 42k tokens") and has
  // no hook for it, so its render is wrapped: collapsed, it is one line, "─── ✓ 42k → 11k tok ───",
  // whose sides close in from the edges for COMPACTION_FOLD_MS after the compaction, then hold still.
  // Expanded (ctrl+o), pi draws the summary as before. Both wraps go through the patch layer
  // (compact-tool-rows/pi-patches.ts) as one feature: when either cannot hold, pi draws its own box.
  type CompactionView = { expanded?: boolean; message?: { tokensBefore?: number } };
  type Render = (this: CompactionView, width: number) => string[];
  const compactionWrapper = (compactionOriginal: Render): Render => function (fullWidth) {
    // The one line hides the summary: without pi's expanded field it could hide an open one.
    if (typeof this.expanded !== "boolean") throw new Error("pi has no CompactionSummaryMessageComponent.expanded");
    const rawTheme = ui?.theme;
    if (!rawTheme || this.expanded) return compactionOriginal.call(this, fullWidth);
    // The last cell stays blank: pi's full screen draws its scrollbar there.
    const width = fullWidth - 1;
    const theme = rowTheme(rawTheme);
    const before = this.message?.tokensBefore;
    const seen = before !== undefined ? compactions.get(before) : undefined;
    const { label, side } = compactionLine(before, seen?.tokensAfter, seen ? Date.now() - seen.at : Infinity, width);
    const [mark, ...rest] = [...label];
    const rule = theme.fg("border", "─".repeat(side));
    const lead = " ".repeat(Math.max(0, Math.floor((width - 2 * side - label.length - 2) / 2)));
    return [truncateToWidth(`${lead}${rule} ${theme.fg("success", mark)}${theme.fg("dim", rest.join(""))} ${rule}`, width, "…")];
  };
  // Pi's box opens on a click through a child laid out under its padding; the one line has no such child,
  // so while it is collapsed a left click on it opens the summary here, as pi's own click does.
  type MouseEvent = { type?: string; button?: string };
  type HandleMouse = (this: CompactionView & { setExpanded?: (expanded: boolean) => void }, event: MouseEvent) => unknown;
  const mouseWrapper = (mouseOriginal: HandleMouse): HandleMouse => function (event) {
    if (this.expanded || !ui?.theme || event.type !== "click" || event.button !== "left") return mouseOriginal.call(this, event);
    this.setExpanded?.(true);
    return { handled: true };
  };
  // The click first: the one line is drawn only where a click can open it.
  const compactionTarget = CompactionSummaryMessageComponent?.prototype;
  const compactionClick = patchMethod<HandleMouse>("compaction line", compactionTarget, "handleMouse", COMPACTION_MOUSE_ORIGINAL, mouseWrapper, ["setExpanded"]);
  const compactionLineView = compactionClick && patchMethod<Render>("compaction line", compactionTarget, "render", COMPACTION_ORIGINAL, compactionWrapper);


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


    return [];
  };

  const widget = (theme: Theme): Component => ({
    render: (width) => renderLines(width, theme),
    invalidate() {},
  });

  const sync = () => {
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
    runFrames(owner, () => {
      requestRender?.();
      return state.kind !== "none";
    });
  };

  const setState = (next: RareState) => {
    state = next;
    sync();
  };

  // A marker's rule stays in the transcript; its label lands for WIPE_DURATION_MS after the entry is made,
  // so an entry from a reopened session is drawn still.
  const markerOwner = {};
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  for (const [customType, kind] of [[MODEL_ENTRY, "model"], [BRANCH_ENTRY, "branch"], [FAILED_ENTRY, "failed"]] as const) {
    pi.registerEntryRenderer<{ label: string }>(customType, (entry, _options, theme) => ({
      render: (width) => [markerLine(kind, entry.data?.label ?? "", Date.now() - Date.parse(entry.timestamp), width, rowTheme(theme))],
      invalidate() {},
    }));
  }
  const addMarker = (customType: string, label: string) => {
    pi.appendEntry(customType, { label });
    const at = Date.now();
    runFrames(markerOwner, (now) => {
      redraw?.();
      return now - at <= WIPE_DURATION_MS + FRAME_MS;
    });
  };
  const noteSwitch = () => {
    clearTimeout(switchTimer);
    switchTimer = setTimeout(() => {
      switchTimer = undefined;
      addMarker(MODEL_ENTRY, currentModel && currentThinking ? `${currentModel} · ${currentThinking}` : currentModel || `thinking ${currentThinking}`);
    }, SWITCH_SETTLE_MS);
  };

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    // Pi gives an extension its redraw function only through a widget, so this one draws nothing.
    ui?.setWidget(FOLD_WIDGET, (tui) => {
      redraw = () => tui.requestRender();
      return { render: () => [], invalidate: () => {} };
    });
    retrySettings = readRetrySettings();
    loadRareSettings();
    retryAttempt = 0;
    activeCompaction = undefined;
    uncounted = undefined;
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
    // After a reload the newer instance's wrapper is in place; restore() leaves it.
    compactionLineView?.restore();
    compactionClick?.restore();
    state = { kind: "none" };
    activeCompaction = undefined;
    retryAttempt = 0;
    ui?.setWidget(WIDGET, undefined);
    ui = undefined;
    requestRender = undefined;
  });
  pi.on("after_provider_response", (event) => {
    const res = event as { status?: number; headers?: Record<string, string> };
    const status = res.status ?? 0;
    if (status === 429 || status >= 500) {
      retryAttempt++;
      const now = Date.now();
      const waitMs = retrySettings.delays.providerRetries ? parseRetryAfterMs(res.headers?.["retry-after"], now) : retryDelayMs(retrySettings.delays, retryAttempt);
      setState({
        kind: "retry",
        status,
        attempt: retryAttempt,
        maxRetries: retrySettings.maxRetries,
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
  pi.on("turn_end", (_event, ctx) => {
    const tokens = uncounted && ctx.getContextUsage()?.tokens;
    if (!uncounted || typeof tokens !== "number") return;
    if (!historyIsStill()) uncounted.tokensAfter = tokens;
    uncounted = undefined;
    redraw?.();
  });
  pi.on("session_compact", (event) => {
    // The transcript's compaction line says what happened; the notice above the editor goes.
    const entry = (event as { compactionEntry?: { tokensBefore?: number } }).compactionEntry;
    const tokensBefore = entry?.tokensBefore ?? activeCompaction?.tokensBefore;
    activeCompaction = undefined;
    const at = Date.now();
    if (tokensBefore !== undefined) {
      uncounted = { tokensAfter: undefined, at };
      compactions.set(tokensBefore, uncounted);
    }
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
    const detail = info.aborted ? "aborted" : withoutControlCodes(info.errorMessage ?? "").trim() || info.reason || "error";
    setState({ kind: "none" });
    addMarker(FAILED_ENTRY, detail);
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
  pi.on("session_tree", (event, ctx) => {
    const { newLeafId, oldLeafId } = event as { newLeafId: string | null; oldLeafId: string | null };
    if (newLeafId === oldLeafId) return;
    const path = (leaf: string | null) => (leaf ? ctx.sessionManager.getBranch(leaf) : []);
    addMarker(BRANCH_ENTRY, branchLabel(path(newLeafId), path(oldLeafId)));
  });
}
