// pi status line for this session's subagents: "agents 2 working · 1 asking · $0.14".
// pi-durable-subagents announces its counts on pi.events whenever they change; its dock above
// the editor shows them only while agents work, so this keeps the spend in view after they finish.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type SubagentActivity = {
  working: number;
  asking: number;
  queued: number;
  paused: number;
  costUsd: number;
};

/** The status text, or undefined when this session has no subagent work or spend to show. */
export function subagentStatusText(activity: SubagentActivity): string | undefined {
  const parts = [
    ...(activity.working ? [`${activity.working} working`] : []),
    ...(activity.asking ? [`${activity.asking} asking`] : []),
    ...(activity.queued ? [`${activity.queued} queued`] : []),
    ...(activity.paused ? [`${activity.paused} paused`] : []),
    ...(activity.costUsd > 0 ? [`$${activity.costUsd.toFixed(2)}`] : []),
  ];
  return parts.length ? `agents ${parts.join(" · ")}` : undefined;
}

export default function (pi: ExtensionAPI) {
  let setStatus: ((text: string | undefined) => void) | undefined;

  pi.on("session_start", (_event, ctx) => {
    setStatus = ctx.hasUI ? (text) => ctx.ui.setStatus("subagent-status", text) : undefined;
    setStatus?.(undefined);
  });

  const stopListening = pi.events.on("durable-subagents:activity", (data) => {
    const activity = data as Partial<SubagentActivity>;
    setStatus?.(
      subagentStatusText({
        working: activity.working ?? 0,
        asking: activity.asking ?? 0,
        queued: activity.queued ?? 0,
        paused: activity.paused ?? 0,
        costUsd: activity.costUsd ?? 0,
      }),
    );
  });
  // The event bus outlives a reload; without this each reload would add one more listener.
  pi.on("session_shutdown", stopListening);
  // Another branch has its own subagent runs; the next activity event sets the status again.
  pi.on("session_tree", () => setStatus?.(undefined));
}
