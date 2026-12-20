// /tatui-session: a dashboard of the current session, built from what pi hands an extension's command
// (the session's entries, the context usage, the model). A figure pi does not record is left out.
import type { ContextUsage, ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import { calculateContextTokens } from "@earendil-works/pi-coding-agent";
import { formatDuration } from "../format.ts";
import { cut } from "./cards.ts";
import { chatAnimation } from "./entry.ts";
import { pluginEnabled } from "../plugins.ts";
import type { ColorToken, DashboardSpec } from "./spec.ts";

/** What /tatui-session reads, all of it from the command's context. */
export type SessionReading = {
  /** Every entry, on every branch: pi's footer totals the cost over these. */
  entries: readonly SessionEntry[];
  /** The entries from the root to the leaf: the replies whose context the model carried. */
  branch: readonly SessionEntry[];
  /** ctx.getContextUsage(): undefined without a model; tokens null after a compaction, until the next reply. */
  context: ContextUsage | undefined;
  modelId: string | undefined;
  /** The session header's ISO timestamp. */
  startedAt: string | undefined;
  now: number;
};

/** Per tool: its time and calls in the session, and its time in each turn (an assistant reply and its tool results). */
type ToolTotals = { ms: number; calls: number; failed: number; longest: number; byTurn: Map<number, number> };

const TREND_TURNS = 12;
const CHART_TURNS = 20;
const TABLE_ROWS = 5;
const EVENTS = 3;

/** The dashboard of `reading`: always valid, from an empty session up. */
export function sessionDashboard(reading: SessionReading): DashboardSpec {
  let cost = 0;
  let calls = 0;
  let failed = 0;
  let cached = false;
  let cacheHit: number | undefined;
  let turn = 0;
  let turns = 0;
  const tools = new Map<string, ToolTotals>();
  const events: { at: number; text: string; token: ColorToken }[] = [];
  for (const entry of reading.entries) {
    if (entry.type === "usage") cost += entry.usage.cost.total;
    else if ((entry.type === "compaction" || entry.type === "branch_summary") && entry.usage) cost += entry.usage.cost.total;
    if (entry.type === "compaction") events.push({ at: Date.parse(entry.timestamp), text: `compacted from ${tokens(entry.tokensBefore)} tokens`, token: "warning" });
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "assistant") {
      turn = turns++;
      const usage = message.usage;
      cost += usage.cost.total;
      cached ||= usage.cacheRead > 0 || usage.cacheWrite > 0;
      // The newest reply's hit rate, as pi's footer shows it.
      const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      cacheHit = prompt > 0 ? usage.cacheRead / prompt : undefined;
      if (message.stopReason === "error" || message.stopReason === "aborted")
        events.push({ at: message.timestamp, text: message.stopReason === "error" ? "reply failed" : "reply stopped", token: message.stopReason === "error" ? "error" : "muted" });
    } else if (message.role === "toolResult") {
      if (message.usage) cost += message.usage.cost.total;
      calls++;
      let tool = tools.get(message.toolName);
      if (!tool) tools.set(message.toolName, (tool = { ms: 0, calls: 0, failed: 0, longest: 0, byTurn: new Map() }));
      tool.calls++;
      if (message.isError) {
        failed++;
        tool.failed++;
        events.push({ at: message.timestamp, text: `${message.toolName} failed`, token: "error" });
      }
      // Results from before pi timed tools have no durationMs: they count as calls, not as time.
      const ms = message.durationMs ?? 0;
      tool.ms += ms;
      tool.longest = Math.max(tool.longest, ms);
      tool.byTurn.set(turn, (tool.byTurn.get(turn) ?? 0) + ms);
    }
  }

  const context = reading.context;
  const spec: DashboardSpec = {
    kind: "dashboard",
    title: "SESSION",
    subtitle: cut([reading.modelId ?? "no model", age(reading.startedAt, reading.now)].filter(Boolean).join(" · "), 40, "…"),
    badge: "subagents",
    kpis: [
      context
        ? { label: "CONTEXT", value: context.percent === null ? "?" : `${context.percent.toFixed(1)}%`, sub: `${context.tokens === null ? "" : `${tokens(context.tokens)} `}of ${tokens(context.contextWindow)} tokens` }
        : { label: "CONTEXT", value: "?", sub: "no model" },
      { label: "COST", value: `$${cost.toFixed(cost < 1 ? 3 : 2)}`, sub: "this session" },
      { label: "TOOL CALLS", value: calls, sub: failed ? `${failed} failed` : "none failed" },
      ...(cached && cacheHit !== undefined ? [{ label: "CACHE", value: `${Math.round(cacheHit * 100)}%`, sub: "hit rate, last reply" }] : []),
    ],
  };
  // pi's footer turns the context share to warning past 70% and to error past 90%; so do these.
  if (context?.percent != null && context.percent > 70) spec.status = context.percent > 90 ? { label: "CRIT", token: "error" } : { label: "HIGH", token: "warning" };
  if (context && context.tokens !== null) {
    const max = Math.round(context.contextWindow / 1000);
    // pi's estimate can pass the window just before it compacts; the bar stops at its end.
    spec.bar = { label: "CONTEXT", parts: [{ label: "used", value: Math.min(max, Math.round(context.tokens / 1000)), token: "accent" }], max, high: max * 0.7, crit: max * 0.9, unit: "K" };
  }

  const ranked = [...tools].filter(([, tool]) => tool.ms > 0).sort((a, b) => b[1].ms - a[1].ms).slice(0, TABLE_ROWS);
  if (ranked.length) {
    const first = Math.max(0, turns - TREND_TURNS);
    const shown = Array.from({ length: turns - first }, (_, i) => first + i);
    const [name, top] = ranked[0];
    spec.table = {
      title: "TOOLS BY TIME",
      column: "TIME",
      unit: "s",
      highlight: 0,
      inspect: cut(`${name} · ${top.calls} call${top.calls === 1 ? "" : "s"}${top.failed ? `, ${top.failed} failed` : ""} · longest ${formatDuration(top.longest)}`, 60, "…"),
      rows: ranked.map(([label, tool]) => ({
        label: cut(label, 16, "…"),
        value: seconds(tool.ms),
        ...(shown.length >= 2 ? { trend: shown.map((t) => seconds(tool.byTurn.get(t) ?? 0)) } : {}),
      })),
    };
  }

  // Context per reply along the branch, skipping replies pi does not count (stopped, failed, no usage).
  const replies: number[] = [];
  for (const entry of reading.branch) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const message = entry.message;
    const used = calculateContextTokens(message.usage);
    if (message.stopReason !== "error" && message.stopReason !== "aborted" && used > 0) replies.push(Math.round(used / 1000));
  }
  const recent = replies.slice(-CHART_TURNS);
  if (recent.length >= 2) spec.chart = { title: `CONTEXT · LAST ${recent.length} TURNS`, values: recent, unit: "K", from: `-${recent.length}`, to: "now" };

  if (events.length)
    spec.events = events
      .sort((a, b) => a.at - b.at)
      .slice(-EVENTS)
      .map((event) => ({ time: new Date(event.at).toTimeString().slice(0, 8), text: cut(event.text, 40, "…"), token: event.token }));
  return spec;
}

/** 412000 as "412K", 1000000 as "1M", 950 as "950". */
function tokens(count: number): string {
  if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
  return count >= 1000 ? `${Math.round(count / 1000)}K` : String(Math.round(count));
}

function seconds(ms: number): number {
  return Math.round(ms / 100) / 10;
}

/** How long ago the session started, as "1h 12m" or "5m"; empty without a start. */
function age(startedAt: string | undefined, now: number): string {
  const started = startedAt === undefined ? Number.NaN : Date.parse(startedAt);
  if (!Number.isFinite(started)) return "";
  const minutes = Math.max(0, Math.floor((now - started) / 60_000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Add /tatui-session. */
export function registerSessionDashboard(pi: ExtensionAPI): void {
  if (!pluginEnabled("sessionDashboard")) return;
  pi.registerCommand("tatui-session", {
    description: "Show a dashboard of this session: context, cost, tool calls and their time",
    handler: async (_args, ctx) => {
      const spec = sessionDashboard({
        entries: ctx.sessionManager.getEntries(),
        branch: ctx.sessionManager.getBranch(),
        context: ctx.getContextUsage(),
        modelId: ctx.model?.id,
        startedAt: ctx.sessionManager.getHeader()?.timestamp,
        now: Date.now(),
      });
      const shown = chatAnimation(pi, spec);
      if ("errors" in shown) ctx.ui.notify(shown.errors.join("; "), "warning");
    },
  });
}
