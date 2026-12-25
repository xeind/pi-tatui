// Pure logic for compacting pi-durable-subagents "dsa-attention" workflow-finished notices. No pi runtime imports.

export type AttentionItem = {
  id?: string;
  rev?: number;
  kind?: string;
  wid?: string;
  call?: string;
  text?: string;
};

export type WorkflowSummaryLine = {
  tone: "success" | "error" | "warning";
  icon: "✓" | "✗" | "■";
  heading: string;
  detail: string;
};

/**
 * Parse a workflow-finished attention item's first line into a concise one-line summary.
 * Drops duplicate parenthesized workflow IDs when name === wid.
 */
export function parseWorkflowFinished(item: AttentionItem): WorkflowSummaryLine {
  const firstLine = (item.text ?? "").split("\n")[0]?.trim() ?? "";
  const m = /^(.+?)\s+\(([^)]+)\)\s+(done|failed|stopped|parked)(?::\s*(.+))?$/.exec(firstLine);
  let name = "";
  let status = "done";
  let detail = firstLine;
  if (m) {
    const [, rawName, wid, st, counts] = m;
    name = rawName !== wid ? rawName : "";
    status = st;
    detail = counts?.trim() ?? st;
  }
  const failed = status === "failed" || /\bfailed\b/.test(detail);
  const stopped = status === "stopped" || status === "parked";
  const tone = failed ? "error" : stopped ? "warning" : "success";
  const icon = failed ? "✗" : stopped ? "■" : "✓";
  const heading = name ? `Workflow ${name} finished` : "Workflow finished";
  return { tone, icon, heading, detail };
}

/** True when every item in a dsa-attention message is a workflow-level finished summary. */
export function isWorkflowFinishedOnly(items: readonly AttentionItem[] | undefined): boolean {
  return Boolean(items && items.length > 0 && items.every((item) => item.kind === "finished" && !item.call));
}
