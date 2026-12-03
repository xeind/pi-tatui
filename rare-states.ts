// Rare agent states widget (Group 9 picks):
//   #1 Command approval gate (ui_prompt_start/end)
//   #15 Unified retry and backoff row + #3 Retry attempt slots (rare.retry: "row" | "slots")
//   #16 Inline model and thinking divider (model_select, thinking_level_select)
//   #17 Session tree branch marker (session_tree)
//   #4 Honest context compaction fold (session_before_compact -> session_compact)
//   #14 Compaction failed notice (session_compact_failed)
import { existsSync, readFileSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { COLOR_SETTINGS_PATH, blend, emphasisColor, rowTheme } from "./compact-tool-rows/drawing.ts";
import { SETTLE_STEPS, formatDuration, runningGlyph, settleLevel } from "./compact-tool-rows/format.ts";
import { FRAME_MS, runFrames, stopFrames } from "./compact-tool-rows/frame-clock.ts";
import {
  DEFAULT_RARE_SETTINGS,
  ROLL_DURATION_MS,
  type RareSettings,
  WIPE_DURATION_MS,
  brailleWipeCells,
  compactionFoldStrip,
  dividerRule,
  formatAttempt,
  formatTokens,
  parseMaxRetries,
  parseRareSettings,
  parseRetryAfterMs,
  retrySlots,
  rolledNumber,
  tintFadeAmount,
} from "./compact-tool-rows/rare-format.ts";

const WIDGET = "rare-states";
const NOTICE_SETTLE_MS = 300;
const NOTICE_HOLD_MS = 5_000;

type RareState =
  | { kind: "none" }
  | { kind: "approval"; title: string; since: number }
  | { kind: "retry"; status: number; attempt: number; maxRetries: number | undefined; retryAt: number | undefined; since: number }
  | { kind: "compacting"; tokensBefore: number | undefined; reason: string; since: number }
  | { kind: "compacted"; tokensBefore: number | undefined; tokensAfter: number | undefined; durationMs: number; since: number }
  | { kind: "compaction-failed"; detail: string; since: number }
  | { kind: "model-divider"; label: string; since: number }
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

    if (state.kind === "approval") {
      const pulse = (Math.sin((now / 1_800) * 2 * Math.PI) + 1) / 2;
      const railCol = blend(theme.colors.border, theme.colors.warning, 0.4 + 0.6 * pulse, "srgb");
      const rail = theme.style("│", { fg: railCol });
      // 0 Change #12: soft background tint fade on approval arrival over 300 ms.
      const tint = tintFadeAmount(since);
      const cmdBg = tint > 0 ? blend(theme.colors.toolPendingBg, theme.colors.warning, 0.25 * tint, "srgb") : theme.colors.toolPendingBg;
      const cmd = theme.style(` ${state.title} `, { fg: theme.colors.text, bg: cmdBg });
      const keys = `${theme.fg("warning", "▸")} ${theme.style("[y]", { fg: theme.colors.accent, bold: true })} ${theme.fg("text", "allow")}  ${theme.style("[n]", { fg: theme.colors.accent, bold: true })} ${theme.fg("dim", "deny")} ${theme.fg("dim", "· awaiting approval")}`;
      return [
        truncateToWidth(` ${rail} ${cmd}`, width, "…"),
        truncateToWidth(` ${rail} ${keys}`, width, "…"),
      ];
    }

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
      const strip = compactionFoldStrip(since, false);
      const before = formatTokens(state.tokensBefore);
      const tail = [before ? `${before} tokens` : "", formatDuration(since)].filter(Boolean).join(" · ");
      return [
        truncateToWidth(
          ` ${theme.fg("accent", runningGlyph(now, 0))} ${theme.fg("text", "Compacting")}  ${theme.fg("accent", strip)}  ${theme.fg("dim", tail)}`,
          width,
          "…",
        ),
      ];
    }

    if (state.kind === "compacted") {
      const strip = compactionFoldStrip(since, true);
      const before = formatTokens(state.tokensBefore);
      // 0 Change #13 (Number rolls to its new value): roll token count from before -> after over 360 ms ease-out.
      const shownAfter =
        state.tokensBefore !== undefined && state.tokensAfter !== undefined
          ? rolledNumber(state.tokensBefore, state.tokensAfter, since)
          : state.tokensAfter;
      const after = formatTokens(shownAfter);
      const size = before && after ? `${after} / ${before}` : before ? `from ${before}` : "";
      const col = glow > 0 ? blend(theme.colors.success, emphasisColor(theme), glow) : theme.colors.success;
      return [
        truncateToWidth(
          ` ${theme.style("✓", { fg: col, bold: glow > 0.3 })} ${theme.fg("accent", "Compacted")}  ${theme.fg("dim", strip)}  ${theme.fg("text", size)} ${theme.fg("dim", `· ${formatDuration(state.durationMs)}`)}`,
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

    if (state.kind === "model-divider" || state.kind === "branch-marker") {
      const lead = state.kind === "branch-marker" ? "├───" : "────";
      const rule = dividerRule(state.label, Math.max(20, width - 2), lead);
      const base = state.kind === "branch-marker" ? theme.colors.accent : theme.colors.dim;
      const leadStyled = state.kind === "branch-marker" ? theme.fg("accent", "├─") + theme.fg("border", "──") : theme.fg("border", rule.left);
      // 0 Change #19 (Braille wiper edge reveal): bright braille edge sweeps left-to-right over 320 ms.
      const wipe = brailleWipeCells(rule.label, since);
      const labelStyled = wipe.done
        ? theme.style(rule.label, { fg: base })
        : theme.style(wipe.revealed, { fg: base }) +
          theme.style(wipe.edge, { fg: emphasisColor(theme), bold: true }) +
          theme.style(wipe.hidden, { fg: theme.colors.border });
      return [truncateToWidth(` ${leadStyled}${labelStyled}${theme.fg("border", rule.right)}`, width, "…")];
    }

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
    if (state.kind === "compacted" || state.kind === "model-divider" || state.kind === "branch-marker") {
      const waitMs = Math.max(0, NOTICE_HOLD_MS - (Date.now() - state.since));
      dismissTimer = setTimeout(() => {
        dismissTimer = undefined;
        state = activeCompaction ? { kind: "compacting", ...activeCompaction } : { kind: "none" };
        sync();
      }, waitMs);
    }
    const animMs =
      state.kind === "compacted"
        ? ROLL_DURATION_MS + FRAME_MS
        : state.kind === "model-divider" || state.kind === "branch-marker"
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

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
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
    clearDismiss();
    state = { kind: "none" };
    activeCompaction = undefined;
    retryAttempt = 0;
    ui?.setWidget(WIDGET, undefined);
    ui = undefined;
    requestRender = undefined;
  });
  pi.on("input", () => {
    if (state.kind === "compaction-failed" || state.kind === "compacted" || state.kind === "model-divider" || state.kind === "branch-marker") {
      setState(activeCompaction ? { kind: "compacting", ...activeCompaction } : { kind: "none" });
    }
  });
  pi.on("ui_prompt_start", (event) => {
    const info = event as { kind?: string; title?: string };
    if (info.kind === "confirm") {
      setState({ kind: "approval", title: info.title?.trim() || "Confirm action", since: Date.now() });
    }
  });
  pi.on("ui_prompt_end", () => {
    if (state.kind === "approval") setState({ kind: "none" });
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
      if (state.kind === "retry") setState({ kind: "none" });
    }
  });
  pi.on("agent_settled", () => {
    retryAttempt = 0;
    if (state.kind === "retry") setState({ kind: "none" });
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
  pi.on("session_compact", (_event, ctx) => {
    const tokensBefore = activeCompaction?.tokensBefore;
    const durationMs = activeCompaction ? Date.now() - activeCompaction.since : 0;
    activeCompaction = undefined;
    const usage = (ctx as { getContextUsage?: () => { tokens?: number } | undefined }).getContextUsage?.();
    setState({
      kind: "compacted",
      tokensBefore,
      tokensAfter: usage?.tokens,
      durationMs,
      since: Date.now(),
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
    const label = currentThinking ? `${currentModel} · ${currentThinking}` : currentModel;
    setState({ kind: "model-divider", label, since: Date.now() });
  });
  pi.on("thinking_level_select", (event) => {
    const info = event as { level?: string; thinkingLevel?: string };
    const level = info.level ?? info.thinkingLevel ?? "";
    if (!level || level === currentThinking) return;
    currentThinking = level;
    const label = currentModel ? `${currentModel} · ${currentThinking}` : `thinking ${currentThinking}`;
    setState({ kind: "model-divider", label, since: Date.now() });
  });
  pi.on("session_tree", () => {
    setState({ kind: "branch-marker", label: "branched session tree", since: Date.now() });
  });
}
