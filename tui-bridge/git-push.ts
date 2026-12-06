// /tui-git: pi-display's git push diagram as it draws today, and the same diagram drawn with tui,
// one above the other on one loop: 2 s pushing, then the landing, then a rest.
//
// The tui version keeps today's layout and colours, and draws the wire on the centre line with the
// nodes, in box lines (design A in pi-display's git-diagram.ts). While pushing, a heavy segment one
// cell long moves half a cell at a time with ╼ and ╾. On landing, a tui spring carries a heavy ━
// front along the wire in the success colour, a short transition lands the tip, and the wire rests
// as a plain ─ line.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { rowTheme } from "../pi-display/compact-tool-rows/drawing.ts";
import { classifyGitCommand, parseGitOutcome } from "../pi-display/compact-tool-rows/git-diagram-format.ts";
import { renderGitDiagram } from "../pi-display/compact-tool-rows/git-diagram.ts";
import { type Paint, type TuiWidget, mix, tuiWidget } from "./widget.ts";

const TODAY = "tui-bridge-git-today";
const TUI = "tui-bridge-git-tui";
const COMMAND = "git push origin main";
const OUTPUT = "To github.com:x/y.git\n   1413b23..f79512c  main -> main";
/** One loop: pushing for RUN_MS, then finished until CYCLE_MS. */
const RUN_MS = 2_000;
const CYCLE_MS = 3_600;
/** Today's layouts: indent, source dots, wire cells and where the status line starts, at 56 columns or more and under. */
const NARROW_WIDTH = 56;
const LAYOUTS = {
  wide: { indent: 6, source: "●──●──●", cells: 5, status: 12 },
  narrow: { indent: 2, source: "●──●", cells: 3, status: 2 },
};
/** A box-line cell by which of its halves are heavy: ─, ╾ (left), ╼ (right) or ━. */
const HALF_LINE = ["─", "╾", "╼", "━"];
/** Today's wire pulse crosses the wire and 3.6 cells past it every 1.3 s. */
const WIRE_PERIOD_MS = 1_300;

const spec = classifyGitCommand(COMMAND);
const outcome = spec && parseGitOutcome(spec, OUTPUT, false, false);

/** Where the loop is: pushing, or finished `settled` ms ago. */
function phase(now: number): { running: true } | { running: false; settled: number } {
  const t = now % CYCLE_MS;
  return t < RUN_MS ? { running: true } : { running: false, settled: t - RUN_MS };
}

type Motion = { head: ReturnType<Paint["tui"]["createSpring"]>; tip: ReturnType<Paint["tui"]["createTransition"]>; wasRunning: boolean };

function drawPush(paint: Paint, motion: Motion): void {
  const { tui, frame, colors } = paint;
  const now = Date.now();
  const at = phase(now);
  const put = (x: number, y: number, value: string, color: number) => tui.text(frame, x, y, value, { fg: `#${color.toString(16).padStart(6, "0")}` });
  const layout = paint.columns < NARROW_WIDTH ? LAYOUTS.narrow : LAYOUTS.wide;
  const halves = layout.cells * 2;
  const wireX = layout.indent + layout.source.length + 1;
  /** Draws the wire: `heavy(half)` says which half cells are heavy, `color(cell)` colours each cell. */
  const wire = (heavy: (half: number) => boolean, color: (cell: number) => number) => {
    for (let cell = 0; cell < layout.cells; cell++) put(wireX + cell, 1, HALF_LINE[(heavy(2 * cell) ? 1 : 0) | (heavy(2 * cell + 1) ? 2 : 0)], color(cell));
  };
  put(1, 0, "tui spring", colors.muted);

  if (at.running) {
    if (!motion.wasRunning) {
      motion.head.set(0);
      motion.tip.set(0);
    }
    motion.wasRunning = true;
    // The pulse: a heavy segment one cell long moves half a cell at a time, and lights the cells it passes.
    const pos = ((now % WIRE_PERIOD_MS) / WIRE_PERIOD_MS) * (halves + 7.2) - 2.4;
    const front = Math.floor(pos);
    wire(
      (half) => half === front || half === front + 1,
      (cell) => mix(colors.border, colors.accent, Math.max(...[2 * cell, 2 * cell + 1].map((half) => Math.exp(-((half - pos) ** 2) / 5)))),
    );
    put(layout.indent, 1, layout.source, colors.accent);
    put(wireX + layout.cells, 1, "▸", colors.accent);
    put(wireX + layout.cells + 2, 1, "○", colors.border);
    put(layout.status, 2, "pushing…", colors.dim);
  } else {
    if (motion.wasRunning) motion.head.to(halves);
    motion.wasRunning = false;
    // A spring carries a heavy front along the wire; behind it the wire is success, ahead of it border.
    const head = motion.head.update(frame);
    if (head >= halves - 1 && motion.tip.target === 0) motion.tip.to(1);
    const tip = motion.tip.update(frame);
    wire(
      (half) => tip < 1 && half + 0.5 < head && half + 0.5 > head - 2,
      (cell) => (head > 2 * cell + 1 ? colors.success : colors.border),
    );
    put(layout.indent, 1, layout.source, colors.border);
    put(wireX + layout.cells, 1, "▸", head >= halves - 0.5 ? colors.success : colors.border);
    put(wireX + layout.cells + 2, 1, tip > 0 ? "●" : "○", tip > 0 ? colors.success : colors.border);
    const note = outcome?.note ?? "fast-forward";
    put(layout.status, 2, layout === LAYOUTS.wide && outcome?.range ? `${outcome.range} · ${note}` : note, colors.dim);
  }
  // The loop never rests, so the demo asks for every frame; the frame clock also redraws today's version.
  frame.animate();
}

export function registerGitPush(pi: ExtensionAPI): void {
  let shown: TuiWidget | undefined;
  let today: ExtensionContext["ui"] | undefined;

  const close = () => {
    shown?.close();
    shown = undefined;
    today?.setWidget(TODAY, undefined);
    today = undefined;
  };

  const open = async (ctx: ExtensionContext) => {
    if (!spec) return;
    // Today's version: pi-display's own renderer, drawn on the frames the tui widget asks for.
    ctx.ui.setWidget(TODAY, (_tui, theme) => ({
      invalidate() {},
      render(width: number): string[] {
        const at = phase(Date.now());
        const lines = renderGitDiagram(spec, outcome, at.running, Date.now(), at.running ? 0 : at.settled, width, rowTheme(theme));
        return [theme.fg("muted", " git push · pi-display today"), ...lines];
      },
    }));
    today = ctx.ui;
    let motion: Motion | undefined;
    shown = await tuiWidget(
      ctx,
      TUI,
      (paint) => {
        motion ??= {
          // Stiff and a little under critical damping: it crosses the wire in about 250 ms and settles with a small give.
          head: paint.tui.createSpring(0, { stiffness: 320, damping: 30 }),
          tip: paint.tui.createTransition(0, { duration: 100 }),
          wasRunning: true,
        };
        drawPush(paint, motion);
      },
      { rows: 3 },
    );
    if (!shown) {
      close();
      ctx.ui.notify("tui-bridge: the tui package did not load; nothing changed.", "warning");
    }
  };

  pi.registerCommand("tui-git", {
    description: "Toggle the git push diagram as pi-display draws it today, above the same diagram drawn with tui",
    handler: async (_args, ctx) => {
      if (shown) close();
      else await open(ctx);
    },
  });
  pi.on("session_shutdown", close);
}
