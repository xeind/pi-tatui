// Example 6: a note in the top-right corner of pi's screen, over whatever is there. `/corner-note
// Build passed` slides it in from the right for 240 ms, then it holds still and asks for no frames.
// A click on its ✕ takes it away; a click anywhere else goes to pi as usual. Without pi-tatui's screen
// fx patch (PI_TATUI_SAFE=1, "patches": false) it falls back to pi's own notice.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type ScreenLayerHandle, easeOut, screenLayer, screenLayerAvailable } from "pi-tatui/draw";

const SLIDE_MS = 240;

export default function (pi: ExtensionAPI): void {
  let note: ScreenLayerHandle | undefined;

  pi.registerCommand("corner-note", {
    description: "Show a note in the corner of the screen",
    handler: async (args, ctx) => {
      const text = args.trim() || "Build passed";
      if (!screenLayerAvailable({ clicks: true })) {
        ctx.ui.notify(text, "info");
        return;
      }
      note?.remove();
      const start = Date.now();
      const label = ` ${text} `;
      /** The ✕'s column in the box as last drawn: a narrow screen cuts the box, and the label gives way. */
      let close = -1;
      const layer = screenLayer({
        // │ label ✕ │
        anchor: { at: "top-right", columns: visibleWidth(label) + 3, rows: 3, inset: { x: 1, y: 1 } },
        movesUntil: start + SLIDE_MS,
        draw(stage, now, theme) {
          // Slide in from the right edge of the box; under reduced motion `now` is already the end.
          const shift = Math.round((1 - easeOut(Math.min(1, (now - start) / SLIDE_MS))) * stage.columns);
          const ink = { fg: theme.colors.text, bg: theme.colors.selectedBg };
          const edge = { fg: theme.colors.border, bg: theme.colors.selectedBg };
          const inner = Math.max(0, stage.columns - 2);
          const layer = stage.layer();
          layer.put(shift, 0, `╭${"─".repeat(inner)}╮`, edge);
          layer.put(shift, 1, "│", edge);
          layer.put(shift + 1, 1, truncateToWidth(label, Math.max(0, inner - 1), "…", true), ink);
          close = stage.columns - 2;
          layer.put(shift + close, 1, "✕", { ...ink, bold: true });
          layer.put(shift + 1 + inner, 1, "│", edge);
          layer.put(shift, 2, `╰${"─".repeat(inner)}╯`, edge);
        },
        onClick: ({ x, y }) => {
          if (y === 1 && x === close) layer.remove();
        },
        onStop: () => (note = undefined),
      });
      note = layer;
    },
  });
  pi.on("session_shutdown", () => {
    note?.remove();
    note = undefined;
  });
}
