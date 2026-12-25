// The cards: kpi (key figures side by side), segments (a bar split into parts, with high and crit
// markers) and card (a thin-bordered box with its title in the top rule). Each is drawn on a Stage and
// timed by a timeline; with `celebrate: true`, confetti falls on a layer above it while it lands.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { CONFETTI_MS, confettiLayers } from "./particles.ts";
import type { CardSpec, ColorToken, KpiSpec, SegmentsSpec } from "./spec.ts";
import { type Ink, Stage } from "./stage.ts";
import { type Timeline, clip, sequence, stagger } from "./timeline.ts";

export type CardKindSpec = KpiSpec | SegmentsSpec | CardSpec;

const KPI_COLUMN_MS = 700;
const KPI_GAP_MS = 100;
/** Below this many columns a kpi column stacks: one row per figure. */
const KPI_COLUMN_MIN = 12;
const PART_MS = 600;
const PART_GAP_MS = 100;
const MARKS_MS = 300;
const BAR_MAX = 48;
const RULE_MS = 400;
const ROW_MS = 300;
const ROW_GAP_MS = 100;
const FOOTER_MS = 300;
const CARD_MIN = 20;
/** Part colours, in order, for parts that name no token. */
const PART_TOKENS: ColorToken[] = ["accent", "mdLink", "success", "warning", "muted"];

function timeline(spec: CardKindSpec): Timeline {
  switch (spec.kind) {
    case "kpi":
      return stagger(KPI_GAP_MS, spec.columns.map((_, i) => clip(`c${i}`, KPI_COLUMN_MS)));
    case "segments":
      return sequence(stagger(PART_GAP_MS, spec.parts.map((_, i) => clip(`p${i}`, PART_MS))), clip("marks", MARKS_MS));
    case "card":
      return sequence(clip("rule", RULE_MS), stagger(ROW_GAP_MS, spec.rows.map((_, i) => clip(`r${i}`, ROW_MS))), clip("footer", FOOTER_MS));
  }
}

/** How long a card plays: its timeline, or the confetti's 2.5 s when it celebrates. */
export function cardPlayMs(spec: CardKindSpec): number {
  return Math.max(timeline(spec).ms, spec.celebrate ? CONFETTI_MS : 0);
}

/** A number counted `share` of the way up, with the decimals it was given; a text typed in as far. */
export function kpiValue(value: number | string, share: number): string {
  if (typeof value === "string") return [...value].slice(0, Math.ceil([...value].length * share)).join("");
  const decimals = Math.min(2, String(value).split(".")[1]?.length ?? 0);
  return (share >= 1 ? value : value * share).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** What a bar without a max spans: its parts, or up to its highest marker when that is more. */
export function openScale(total: number, high = 0, crit = 0): number {
  return Math.max(total, high, crit) || 1;
}

/** The segments' total, the scale the bar spans, and whether the total passed high or crit. */
export function segmentsState(spec: SegmentsSpec): { total: number; scale: number; past?: "high" | "crit" } {
  const total = spec.parts.reduce((sum, part) => sum + part.value, 0);
  const scale = spec.max ?? openScale(total, spec.high, spec.crit);
  const past = spec.crit !== undefined && total >= spec.crit ? "crit" : spec.high !== undefined && total >= spec.high ? "high" : undefined;
  return { total, scale, past };
}

/**
 * `text` cut to `columns`, ending in `ellipsis` when cut. Plain text, for Stage.put: pi-tui's
 * truncateToWidth adds style resets, which a stage would print as text.
 */
export function cut(text: string, columns: number, ellipsis: string): string {
  if (columns <= 0) return "";
  if (visibleWidth(text) <= columns) return text;
  const room = columns - visibleWidth(ellipsis);
  let out = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (visibleWidth(out + segment) > room) break;
    out += segment;
  }
  return out + ellipsis;
}

/** FNV-1a of the spec: the confetti's seed, the same each time the card lands. */
function seedOf(spec: CardKindSpec): number {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(spec)) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

/** The rows of a card `elapsedMs` after it landed, no wider than `width`. */
export function drawCard(spec: CardKindSpec, elapsedMs: number, width: number, theme: Theme): string[] {
  const play = cardPlayMs(spec);
  const progress = timeline(spec).at(Math.min(elapsedMs, play));
  const colors = theme.colors as Record<string, Color | undefined>;
  const color = (token: string): Color => colors[token] ?? theme.colors.accent;
  const accent = color(spec.color ?? "accent");
  const ink = {
    dim: { fg: color("dim") },
    text: { fg: color("text") },
    border: { fg: color("border") },
    accent: { fg: accent, bold: true },
  } satisfies Record<string, Ink>;
  const fit = (text: string, columns: number) => cut(text, columns, "…");

  let stage: Stage;
  switch (spec.kind) {
    case "kpi": {
      const n = spec.columns.length;
      const columnWidth = Math.floor(width / n);
      if (columnWidth < KPI_COLUMN_MIN) {
        // Stacked: label, value, sub on one row per figure.
        stage = new Stage(width, n);
        const layer = stage.layer();
        spec.columns.forEach((column, i) => {
          const share = progress[`c${i}`];
          if (share <= 0) return;
          let x = layer.put(1, i, fit(column.label, width - 2), ink.dim) + 1;
          x = layer.put(x, i, kpiValue(column.value, share), ink.accent) + 1;
          if (column.sub) layer.put(x, i, column.sub, ink.dim);
        });
        break;
      }
      const rows = spec.columns.some((column) => column.sub) ? 3 : 2;
      stage = new Stage(width, rows);
      const layer = stage.layer();
      spec.columns.forEach((column, i) => {
        const x = i * columnWidth;
        if (i > 0) for (let y = 0; y < rows; y++) layer.put(x, y, "│", ink.border);
        const share = progress[`c${i}`];
        if (share <= 0) return;
        const room = columnWidth - 3;
        layer.put(x + 2, 0, fit(column.label, room), ink.dim);
        layer.put(x + 2, 1, fit(kpiValue(column.value, share), room), ink.accent);
        if (column.sub) layer.put(x + 2, 2, fit(column.sub, room), ink.dim);
      });
      break;
    }
    case "segments": {
      stage = new Stage(width, 3);
      const layer = stage.layer();
      const marks = stage.layer();
      const { total, scale, past } = segmentsState(spec);
      const amount = `${kpiValue(total, 1)}${spec.max !== undefined ? `/${kpiValue(spec.max, 1)}` : ""}${spec.unit ? ` ${spec.unit}` : ""}`;
      const label = fit(spec.label, width - visibleWidth(amount) - 4);
      layer.put(layer.put(1, 0, label, ink.text) + 2, 0, amount, progress.marks > 0 && past ? { fg: color(past === "crit" ? "error" : "warning"), bold: true } : ink.dim);
      const bar = Math.max(4, Math.min(BAR_MAX, width - 2));
      const cell = (value: number) => Math.round((Math.min(value, scale) / scale) * bar);
      layer.put(1, 1, "░".repeat(bar), ink.border);
      let before = 0;
      const legend: [string, Ink][] = [];
      spec.parts.forEach((part, i) => {
        const fill = { fg: color(part.token ?? PART_TOKENS[i % PART_TOKENS.length]) };
        const from = cell(before);
        const to = cell(before + part.value * progress[`p${i}`]);
        if (to > from) layer.put(1 + from, 1, "█".repeat(to - from), fill);
        before += part.value;
        legend.push(["■ ", fill], [`${part.label} `, ink.dim], [`${kpiValue(part.value, 1)}  `, ink.text]);
      });
      if (progress.marks > 0) {
        for (const [at, token] of [
          [spec.high, "warning"],
          [spec.crit, "error"],
        ] as const) {
          if (at !== undefined) marks.put(1 + Math.min(bar - 1, cell(at)), 1, "┃", { fg: color(token), bold: true });
        }
      }
      let x = 1;
      for (const [text, style] of legend) x = layer.put(x, 2, text, style);
      break;
    }
    case "card": {
      const inner = (row: CardSpec["rows"][number]) => visibleWidth(row.label) + 2 + visibleWidth(row.value);
      const wanted = Math.max(CARD_MIN, visibleWidth(spec.title) + 6, (spec.footer ? visibleWidth(spec.footer) : 0) + 6, ...spec.rows.map((row) => inner(row) + 4));
      const cardWidth = Math.min(width, wanted);
      const bottom = spec.rows.length + 1;
      stage = new Stage(width, bottom + 1);
      const layer = stage.layer();
      // A rule drawn left to right as far as `share`, with `name` in it.
      const rule = (y: number, left: string, right: string, name: string | undefined, nameInk: Ink, share: number) => {
        const reveal = Math.ceil(cardWidth * share);
        const parts: [string, Ink][] = [[left, ink.border]];
        let used = 1;
        if (name) {
          const shown = fit(name, cardWidth - 6);
          parts.push(["─ ", ink.border], [shown, nameInk], [" ", ink.border]);
          used += 3 + visibleWidth(shown);
        }
        parts.push(["─".repeat(Math.max(0, cardWidth - used - 1)), ink.border], [right, ink.border]);
        let x = 0;
        for (const [text, style] of parts) {
          if (x >= reveal) break;
          x = layer.put(x, y, cut(text, reveal - x, ""), style);
        }
      };
      rule(0, "╭", "╮", spec.title, ink.accent, progress.rule);
      spec.rows.forEach((row, i) => {
        const share = progress[`r${i}`];
        if (share <= 0) return;
        const y = i + 1;
        layer.put(0, y, "│", ink.border);
        layer.put(cardWidth - 1, y, "│", ink.border);
        const value = fit(kpiValue(row.value, share), Math.max(1, cardWidth - 6));
        layer.put(2, y, fit(row.label, cardWidth - 5 - visibleWidth(value)), ink.dim);
        layer.put(cardWidth - 2 - visibleWidth(value), y, value, ink.text);
      });
      if (progress.footer > 0) rule(bottom, "╰", "╯", spec.footer, ink.dim, progress.footer);
      break;
    }
  }
  if (spec.celebrate && elapsedMs < CONFETTI_MS) confettiLayers(stage, seedOf(spec), elapsedMs, theme);
  return stage.lines(theme.getColorMode());
}
