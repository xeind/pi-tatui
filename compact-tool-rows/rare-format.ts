// Pure logic for Group 9 Rare agent states (#3 retry slots, #15 unified retry/backoff,
// #16 model/thinking divider, #17 branch fork marker, #4 honest compaction fold, #14 compaction failed).
// No pi runtime imports, so node:test can load it directly.
import { landsAtOnce } from "../tui-bridge/frame-clock.ts";

export const RETRY_STYLES = ["row", "slots"] as const;
export type RetryStyle = (typeof RETRY_STYLES)[number];
export type RareSettings = { retry: RetryStyle };
export const DEFAULT_RARE_SETTINGS: RareSettings = { retry: "row" };

/** Read `{ "rare": { "retry": "row" | "slots" } }` from pi-tatui.json. */
export function parseRareSettings(source: string): { rare: RareSettings; problems: string[] } {
  const rare: RareSettings = { ...DEFAULT_RARE_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(source) as { rare?: unknown } | null)?.rare;
  } catch {
    return { rare, problems: [] };
  }
  if (entries === undefined) return { rare, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    return { rare, problems: ['"rare" must be an object'] };
  }
  for (const [key, value] of Object.entries(entries)) {
    if (key !== "retry") {
      problems.push(`"rare.${key}" is not a setting`);
    } else if (!RETRY_STYLES.includes(value as RetryStyle)) {
      problems.push(`"rare.retry" must be one of ${RETRY_STYLES.map((s) => JSON.stringify(s)).join(", ")}`);
    } else {
      rare.retry = value as RetryStyle;
    }
  }
  return { rare, problems };
}

/** Read `retry.maxRetries` from pi's settings.json text, or undefined if unset/invalid. */
export function parseMaxRetries(settingsText: string): number | undefined {
  try {
    const val = (JSON.parse(settingsText) as { retry?: { maxRetries?: unknown } } | null)?.retry?.maxRetries;
    return typeof val === "number" && Number.isInteger(val) && val > 0 ? val : undefined;
  } catch {
    return undefined;
  }
}

/** How long pi waits before it tries again: from its settings.json, else pi's defaults. */
export type RetryDelays = { baseDelayMs: number; maxAgentDelayMs: number; providerRetries: boolean };

/** Read pi's retry waits from its settings.json text. `providerRetries`: the provider tries again itself, after the wait its header names. */
export function parseRetryDelays(settingsText: string): RetryDelays {
  let retry: { baseDelayMs?: unknown; maxAgentDelayMs?: unknown; provider?: { maxRetries?: unknown } | null } | null | undefined;
  try {
    retry = (JSON.parse(settingsText) as { retry?: typeof retry } | null)?.retry;
  } catch {
    retry = undefined;
  }
  const { baseDelayMs, maxAgentDelayMs } = retry ?? {};
  return {
    baseDelayMs: typeof baseDelayMs === "number" ? baseDelayMs : 2_000,
    maxAgentDelayMs: typeof maxAgentDelayMs === "number" ? maxAgentDelayMs : 60_000,
    providerRetries: Number(retry?.provider?.maxRetries ?? 0) > 0,
  };
}

/** The wait before retry number `attempt`: doubled each time up to pi's cap. */
export function retryDelayMs(delays: RetryDelays, attempt: number): number {
  return Math.min(delays.baseDelayMs * 2 ** Math.max(0, attempt - 1), delays.maxAgentDelayMs);
}

/** Parse an HTTP `retry-after` header value (seconds or HTTP-date) into milliseconds, or undefined. */
export function parseRetryAfterMs(header: unknown, now: number): number | undefined {
  if (typeof header !== "string" && typeof header !== "number") return undefined;
  const raw = String(header).trim();
  if (!raw) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const secs = Number(raw);
    return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : undefined;
  }
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - now);
  return undefined;
}

/** Format attempt counter: "2/3" when maxRetries is known, or "2" when unknown. */
export function formatAttempt(attempt: number, maxRetries: number | undefined): string {
  return maxRetries !== undefined ? `${attempt}/${maxRetries}` : String(attempt);
}

/** Format token count compactly: 184200 -> "184k", 850 -> "850". */
export function formatTokens(tokens: number | undefined): string {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens < 0) return "";
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(Math.round(tokens));
}

export type RetrySlot = "failed" | "active" | "pending";

/** Slot states for card #3 (Retry attempt slots): failed tries, active spinner, pending circles. */
export function retrySlots(attempt: number, maxRetries: number | undefined): RetrySlot[] {
  const total = Math.max(attempt, maxRetries ?? attempt);
  return Array.from({ length: total }, (_, idx) => (idx + 1 < attempt ? "failed" : idx + 1 === attempt ? "active" : "pending"));
}

/**
 * Honest compaction fold strip (card #4): shaded blocks compress inward while compacting (no fake percentage).
 */
export function compactionFoldStrip(elapsedMs: number): string {
  const period = 1_600;
  const phase = (Math.sin((elapsedMs / period) * 2 * Math.PI - Math.PI / 2) + 1) / 2; // 0..1
  if (phase < 0.33) return "░▒▓██▓▒░";
  if (phase < 0.66) return " ▒▓██▓▒ ";
  return "  ▓██▓  ";
}

/** How long the compaction line folds in: under the 300 ms cap of ui-craft motion.md §4. */
export const COMPACTION_FOLD_MS = 280;
/** Cells of rule on each side of the compaction line once it is still. */
const FOLD_REST_SIDE = 3;

/**
 * The compaction line, `elapsedMs` after the compaction ended: its label and how many rule cells
 * stand on each side. The sides start at the edges of `width` and close in, easing out, to
 * FOLD_REST_SIDE cells by COMPACTION_FOLD_MS; from then on the line is still. Without an after count
 * (a compaction drawn from history) the label says what it was compacted from.
 */
export function compactionLine(before: number | undefined, after: number | undefined, elapsedMs: number, width: number): { label: string; side: number } {
  const from = formatTokens(before);
  const to = formatTokens(after);
  const label = from && to ? `✓ ${from} → ${to} tok` : from ? `✓ compacted from ${from} tok` : "✓ compacted";
  const widest = Math.floor((width - [...label].length - 2) / 2);
  if (widest <= FOLD_REST_SIDE) return { label, side: FOLD_REST_SIDE };
  const progress = Math.min(1, Math.max(0, elapsedMs / COMPACTION_FOLD_MS));
  const eased = 1 - (1 - progress) ** 4;
  return { label, side: Math.round(widest - (widest - FOLD_REST_SIDE) * eased) };
}

/** Build a centered-left horizontal divider rule of `width` columns around `label`. */
export function dividerRule(label: string, width: number, lead = "────"): { left: string; label: string; right: string } {
  const padded = ` ${label.trim()} `;
  const rem = Math.max(2, width - lead.length - padded.length);
  return { left: lead, label: padded, right: "─".repeat(rem) };
}

export type PathEntry = { id: string; type: string; message?: { role?: string } };

/** Label after a tree move, from the root-first paths to the new and old leaf. */
export function branchLabel(newPath: readonly PathEntry[], oldPath: readonly PathEntry[]): string {
  const turn = newPath.filter((entry) => entry.type === "message" && entry.message?.role === "user").length;
  const kept = new Set(newPath.map((entry) => entry.id));
  const hidden = oldPath.filter((entry) => entry.type === "message" && !kept.has(entry.id)).length;
  const from = turn > 0 ? `branched from turn ${turn}` : "branched from the start";
  return hidden > 0 ? `${from} · ${hidden} earlier ${hidden === 1 ? "message" : "messages"} hidden` : from;
}

/** Duration of braille wiper edge reveal (#19): ease-out, under the 300 ms cap of motion.md §4. */
export const WIPE_DURATION_MS = 280;

/** Split `label` into revealed text, 2-cell braille wiper edge (`⠇⠂`), and unrevealed padding (card #19). */
export function brailleWipeCells(
  label: string,
  elapsedMs: number,
  durationMs = WIPE_DURATION_MS,
): { revealed: string; edge: string; hidden: string; done: boolean } {
  if (elapsedMs >= durationMs || label.length === 0 || landsAtOnce()) {
    return { revealed: label, edge: "", hidden: "", done: true };
  }
  const part = Math.min(1, Math.max(0, elapsedMs / durationMs));
  const eased = 1 - (1 - part) ** 3;
  const cursor = Math.min(label.length, Math.floor(eased * label.length));
  const rem = label.length - cursor;
  const edgeLen = Math.min(2, rem);
  const edge = "⠇⠂".slice(0, edgeLen);
  const hidden = " ".repeat(Math.max(0, rem - edgeLen));
  return { revealed: label.slice(0, cursor), edge, hidden, done: false };
}

