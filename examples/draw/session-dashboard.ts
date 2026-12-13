// Example 4: a dashboard in the chat. `/session-dashboard` appends a session monitor: figures, context by
// part against its limits, tools by time with trends, and context over the last turns with events. It
// lands in 1.4 s, folds to one line 4 s after, and a click or /replay plays it again. The numbers here
// are fixed; an extension would read its own.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type DashboardSpec, chatAnimation } from "pi-tatui/draw";

const SESSION: DashboardSpec = {
  kind: "dashboard",
  title: "SESSION",
  subtitle: "pi-tatui · opus 5.5 · 1h 12m",
  status: { label: "HIGH", token: "warning" },
  kpis: [
    { label: "CONTEXT", value: 412_000, sub: "of 1M tokens" },
    { label: "COST", value: "$4.82", sub: "this session" },
    { label: "TOOL CALLS", value: 186, sub: "12 failed" },
    { label: "CACHE", value: "91%", sub: "hit rate" },
  ],
  bar: {
    label: "CONTEXT, BY PART",
    parts: [
      { label: "files", value: 210, token: "accent" },
      { label: "tool output", value: 140, token: "mdLink" },
      { label: "chat", value: 44, token: "success" },
      { label: "system", value: 18, token: "muted" },
    ],
    max: 1000,
    high: 700,
    crit: 900,
    unit: "K",
  },
  table: {
    title: "TOOLS BY TIME",
    column: "TIME",
    unit: "s",
    highlight: 0,
    inspect: "bash · 74 calls · longest 48 s (verify.sh)",
    rows: [
      { label: "bash", value: 412, trend: [3, 5, 4, 8, 12, 9, 14, 20, 18, 26, 31, 30] },
      { label: "read", value: 188, trend: [6, 7, 6, 8, 7, 9, 8, 9, 10, 9, 11, 10] },
      { label: "edit", value: 140, trend: [2, 4, 7, 6, 9, 8, 6, 5, 7, 6, 4, 3] },
      { label: "subagents", value: 96, trend: [0, 0, 0, 2, 9, 14, 12, 10, 4, 0, 0, 0] },
      { label: "web", value: 61, trend: [5, 4, 3, 3, 2, 2, 1, 1, 1, 0, 0, 0] },
    ],
  },
  chart: {
    title: "CONTEXT · LAST 20 TURNS",
    values: [40, 62, 75, 90, 120, 135, 160, 182, 210, 228, 250, 270, 300, 318, 330, 352, 370, 388, 401, 412],
    threshold: 800,
    unit: "K",
    from: "-20",
    to: "now",
  },
  events: [
    { time: "13:35:36", text: "verify.sh exit 0", token: "success" },
    { time: "13:36:02", text: "context past 400K", token: "warning" },
  ],
};

export default function (pi: ExtensionAPI): void {
  pi.registerCommand("session-dashboard", {
    description: "Show a dashboard of this session",
    handler: async (_args, ctx) => {
      const shown = chatAnimation(pi, SESSION);
      if ("errors" in shown) ctx.ui.notify(shown.errors.join("; "), "warning");
    },
  });
}
