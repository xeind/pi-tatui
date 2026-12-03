// Pure logic for Group 9 Rare agent states (#1 approval gate, #3 retry slots, #15 unified retry/backoff,
// #16 model/thinking divider, #17 branch fork marker, #4 honest compaction fold, #14 compaction failed).
// No pi runtime imports, so node:test can load it directly.

export const RETRY_STYLES = ["row", "slots"] as const;
export type RetryStyle = (typeof RETRY_STYLES)[number];
export type RareSettings = { retry: RetryStyle };
export const DEFAULT_RARE_SETTINGS: RareSettings = { retry: "row" };

/** Read `{ "rare": { "retry": "row" | "slots" } }` from compact-tool-rows.json. */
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
 * Honest compaction fold strip (card #4): shaded blocks compress inward while compacting (no fake percentage),
 * and settle to a dense core once done.
 */
export function compactionFoldStrip(elapsedMs: number, done: boolean): string {
  if (done) return "  ████  ";
  const period = 1_600;
  const phase = (Math.sin((elapsedMs / period) * 2 * Math.PI - Math.PI / 2) + 1) / 2; // 0..1
  if (phase < 0.33) return "░▒▓██▓▒░";
  if (phase < 0.66) return " ▒▓██▓▒ ";
  return "  ▓██▓  ";
}

/** Build a centered-left horizontal divider rule of `width` columns around `label`. */
export function dividerRule(label: string, width: number, lead = "────"): { left: string; label: string; right: string } {
  const padded = ` ${label.trim()} `;
  const rem = Math.max(2, width - lead.length - padded.length);
  return { left: lead, label: padded, right: "─".repeat(rem) };
}

/** Duration of rare number roll (#13, motion.md §4 rare tier: 360 ms ease-out). */
export const ROLL_DURATION_MS = 360;

/** Ease-out cubic integer roll from `from` to `to` over `durationMs` (card #13). */
export function rolledNumber(from: number, to: number, elapsedMs: number, durationMs = ROLL_DURATION_MS): number {
  const part = Math.min(1, Math.max(0, elapsedMs / durationMs));
  const eased = 1 - (1 - part) ** 3;
  return Math.round(from + (to - from) * eased);
}

/** Duration of braille wiper edge reveal (#19, motion.md §4 rare tier: 320 ms ease-out). */
export const WIPE_DURATION_MS = 320;

/** Split `label` into revealed text, 2-cell braille wiper edge (`⠇⠂`), and unrevealed padding (card #19). */
export function brailleWipeCells(
  label: string,
  elapsedMs: number,
  durationMs = WIPE_DURATION_MS,
): { revealed: string; edge: string; hidden: string; done: boolean } {
  if (elapsedMs >= durationMs || label.length === 0) {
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

/** Duration of background tint fade (#12, motion.md §4 occasional tier: 300 ms ease-out). */
export const TINT_FADE_MS = 300;

/** Soft background tint intensity: 1 at arrival, easing out to 0 over `durationMs` (card #12). */
export function tintFadeAmount(elapsedMs: number, durationMs = TINT_FADE_MS): number {
  if (elapsedMs <= 0) return 1;
  if (elapsedMs >= durationMs) return 0;
  const part = elapsedMs / durationMs;
  return (1 - part) ** 3;
}
