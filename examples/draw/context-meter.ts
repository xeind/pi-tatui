// Example 5: a live strip above the editor. It shows how full the context window is, and after each
// turn the bar eases from the old share to the new one, then holds still: the widget asks for frames
// only while the bar moves. The handle's update() gives it new data; remove() takes it away.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type TuiWidget, currentMotion, easeOut, tuiWidget } from "pi-tatui/draw";

/** The share shown before the newest reading, the newest one, and when it arrived. */
type Reading = { from: number; to: number; at: number };
const EASE_MS = 600;

function share(ctx: ExtensionContext): number {
  return Math.max(0, Math.min(100, ctx.getContextUsage()?.percent ?? 0));
}

export default function (pi: ExtensionAPI): void {
  let meter: TuiWidget<Reading> | undefined;
  let reading: Reading = { from: 0, to: 0, at: 0 };

  pi.on("session_start", (_event, ctx) => {
    const now = share(ctx);
    reading = { from: now, to: now, at: Date.now() };
    meter = tuiWidget(ctx, "example-context-meter", {
      rows: 1,
      data: reading,
      draw(stage, { from, to, at }, now, theme) {
        // Under motion "reduced" or "off" the new share shows at once.
        const u = currentMotion() === "full" ? Math.min(1, Math.max(0, (now - at) / EASE_MS)) : 1;
        const shown = from + (to - from) * easeOut(u);
        const layer = stage.layer();
        const label = ` context ${Math.round(shown)}%`;
        const end = layer.put(0, 0, label, { fg: theme.colors.muted });
        // Narrow panes keep the label; the bar takes what is left, up to 30 columns.
        const span = Math.min(30, stage.columns - end - 2);
        if (span >= 4) {
          const filled = Math.round((span * shown) / 100);
          const ink = shown >= 80 ? theme.colors.warning : theme.colors.accent;
          layer.put(end + 1, 0, "━".repeat(filled), { fg: ink });
          layer.put(end + 1 + filled, 0, "─".repeat(span - filled), { fg: theme.colors.border });
        }
        return u < 1 && from !== to;
      },
    });
  });
  pi.on("turn_end", (_event, ctx) => {
    reading = { from: reading.to, to: share(ctx), at: Date.now() };
    meter?.update(reading);
  });
  pi.on("session_shutdown", () => {
    meter?.remove();
    meter = undefined;
  });
}
