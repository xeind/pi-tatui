// Compact one-line renderer for pi-durable-subagents "dsa-attention" finished-workflow notices.
// Leaves questions, stalls, conflicts, and budget alerts clearly visible; expands to full digest on Ctrl+O.
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { cleanValue } from "./control-codes.ts";
import { rowTheme } from "./drawing.ts";
import { type AttentionItem, isWorkflowFinishedOnly, parseWorkflowFinished } from "./workflow-summary-format.ts";

const ALERT_HEAD: Record<string, { icon: string; title: string; tone: "accent" | "success" | "warning" }> = {
  question: { icon: "?", title: "asks the main agent", tone: "accent" },
  finished: { icon: "✓", title: "finished", tone: "success" },
  stall: { icon: "…", title: "no activity", tone: "warning" },
  unknown: { icon: "!", title: "outcome unknown", tone: "warning" },
  conflict: { icon: "!", title: "shares a worktree", tone: "warning" },
  budget: { icon: "$", title: "budget reached", tone: "warning" },
  environment: { icon: "!", title: "could not start", tone: "warning" },
};

function renderCompactCard(theme: Theme, tone: "accent" | "success" | "warning", heading: string, body: string[], width: number, expanded: boolean): string[] {
  const w = Math.floor(width);
  const inner = Math.max(1, w - 4);
  const border = (t: string) => theme.fg(tone, t);
  const head = truncateToWidth(` ${heading} `, w - 3);
  const lines = [border("╭─") + theme.style(head, { fg: theme.colors[tone], bold: true }) + border("─".repeat(Math.max(0, w - 3 - visibleWidth(head))) + "╮")];
  const wrapped = body.flatMap((line) => wrapTextWithAnsi(line, inner));
  const shown = expanded ? wrapped : wrapped.slice(0, 6);
  for (const line of shown) {
    lines.push(`${border("│")} ${line}${" ".repeat(Math.max(0, inner - visibleWidth(line)))} ${border("│")}`);
  }
  if (shown.length < wrapped.length) {
    const more = theme.fg("dim", truncateToWidth(`… ${wrapped.length - shown.length} more lines`, inner));
    lines.push(`${border("│")} ${more}${" ".repeat(Math.max(0, inner - visibleWidth(more)))} ${border("│")}`);
  }
  lines.push(border(`╰${"─".repeat(w - 2)}╯`));
  return lines;
}

/**
 * Register a compact renderer for `dsa-attention` so workflow-finished notices draw as one quiet row
 * instead of a tall green box, while questions/stalls/conflicts stay full cards.
 */
export function registerWorkflowSummary(pi: ExtensionAPI): void {
  if (typeof pi.registerMessageRenderer !== "function") return;
  pi.registerMessageRenderer("dsa-attention", (message, options, rawTheme) => {
    const items = cleanValue((message.details as { items?: AttentionItem[] } | undefined)?.items);
    if (!items?.length) return undefined;
    const theme = rowTheme(rawTheme);
    const expanded = Boolean(options?.expanded);
    // Like pi's own rows, the notice leaves the last cell of its width blank: pi's full screen draws its
    // scrollbar there.

    if (isWorkflowFinishedOnly(items)) {
      return {
        invalidate() {},
        render(fullWidth: number): string[] {
          const width = fullWidth - 1;
          const out: string[] = [];
          for (const item of items) {
            const s = parseWorkflowFinished(item);
            const detail = s.detail ? ` ${theme.fg("dim", `· ${s.detail}`)}` : "";
            out.push(truncateToWidth(`  ${theme.fg(s.tone, s.icon)} ${theme.fg("dim", s.heading)}${detail}`, width, "…"));
            if (expanded && item.text) {
              for (const line of item.text.split("\n").slice(1)) {
                if (line.trim()) out.push(truncateToWidth(`    ${theme.fg("dim", line)}`, width, "…"));
              }
            }
          }
          return out;
        },
      };
    }

    return {
      invalidate() {},
      render(fullWidth: number): string[] {
        const width = fullWidth - 1;
        return items.flatMap((item) => {
          const h = ALERT_HEAD[item.kind ?? "unknown"] ?? ALERT_HEAD.unknown;
          const key = item.call ? item.call.split("/").at(-1)?.replace(/@1$/, "") ?? item.wid ?? "" : item.wid ?? "";
          const subject = item.kind === "finished" && !item.call ? "Workflow" : `Subagent ${key}`;
          const heading = `${h.icon} ${subject} ${h.title}`;
          const body = (item.text ?? "").split("\n").filter((l) => l.trim());
          return renderCompactCard(theme, h.tone, heading, body, width, expanded);
        });
      },
    };
  });
}
