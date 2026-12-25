// Example 3: an entry drawn by hand on a Stage and a timeline. `/orbit` appends an entry; its renderer
// draws a rule, then three dots that spring into place one after another, and holds still once the
// timeline ends. The shared frame clock asks for each frame and stops when the timeline is over.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FRAME_MS, Stage, clip, currentMotion, runFrames, sequence, springTo, stagger } from "pi-tatui/draw";

const ENTRY = "example.orbit";
const TIMELINE = sequence(clip("rule", 400), stagger(150, [clip("a", 500), clip("b", 500), clip("c", 500)]));

export default function (pi: ExtensionAPI): void {
  let requestRender: (() => void) | undefined;
  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    // An extension gets pi's redraw only through a widget; this one draws nothing.
    ctx.ui?.setWidget("example-orbit-clock", (tui) => {
      requestRender = () => tui.requestRender();
      return { render: () => [], invalidate: () => {} };
    });
  });
  pi.registerCommand("orbit", { description: "Draw three dots landing on a rule", handler: async () => pi.appendEntry(ENTRY, {}) });
  pi.registerEntryRenderer(ENTRY, (entry, _options, theme) => {
    const landed = Date.parse(entry.timestamp);
    const owner = {};
    return {
      render(width: number): string[] {
        // Under motion "reduced" or "off" the last frame draws at once.
        const elapsed = currentMotion() === "full" ? Date.now() - landed : TIMELINE.ms;
        if (elapsed < TIMELINE.ms) runFrames(owner, (now) => (requestRender?.(), now - landed <= TIMELINE.ms + FRAME_MS));
        const at = TIMELINE.at(Math.min(elapsed, TIMELINE.ms));
        const span = Math.max(4, Math.min(40, width - 2));
        // pi's full screen draws its scrollbar over the last cell of an entry's width: leave it blank.
        const stage = new Stage(width - 1, 2);
        const rule = stage.layer();
        const dots = stage.layer();
        rule.put(1, 1, "─".repeat(Math.round(span * at.rule)), { fg: theme.colors.border });
        (["a", "b", "c"] as const).forEach((name, i) => {
          if (at[name] <= 0) return;
          const target = Math.round(((i + 1) * span) / 4);
          dots.put(1 + Math.max(0, Math.min(span - 1, Math.round(springTo(0, target, at[name])))), 1, "●", { fg: theme.colors.accent });
        });
        dots.put(1, 0, at.c >= 1 ? "in orbit" : "launching", { fg: theme.colors.dim });
        return stage.lines(theme.getColorMode());
      },
      invalidate() {},
    };
  });
}
