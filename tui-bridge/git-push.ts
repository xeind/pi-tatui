// /tui-git: pi-display's git push diagram as it draws today, and the same diagram drawn with tui,
// one above the other on one loop: 2 s pushing, then the landing, then a rest.
//
// The tui version keeps today's layout and colours. Two things change: the wire is a braille canvas,
// so the pulse moves in half-cell steps instead of whole cells, and the landing is a spring that
// carries the fill along the wire, with a short transition that lands the tip.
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
/** Today's layout at 56 columns or more: indent, source dots, wire, arrow, tip. */
const INDENT = 6;
const SOURCE = "●──●──●";
const WIRE_CELLS = 5;
const WIRE_DOTS = WIRE_CELLS * 2;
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
  put(1, 0, "tui canvas + spring", colors.muted);

  const wireX = INDENT + SOURCE.length + 1;
  const canvas = tui.createCanvas("braille");
  canvas.resize(WIRE_CELLS, 1);
  if (at.running) {
    if (!motion.wasRunning) {
      motion.head.set(0);
      motion.tip.set(0);
    }
    motion.wasRunning = true;
    // The pulse: a two-dot-high head that slides along the wire's floor, half a cell at a time.
    const pos = ((now % WIRE_PERIOD_MS) / WIRE_PERIOD_MS) * (WIRE_DOTS + 7.2) - 2.4;
    for (let cell = 0; cell < WIRE_CELLS; cell++) {
      let glow = 0;
      for (const dot of [cell * 2, cell * 2 + 1]) glow = Math.max(glow, Math.exp(-((dot - pos) ** 2) / 5));
      const color = mix(colors.border, colors.accent, glow);
      for (const dot of [cell * 2, cell * 2 + 1]) {
        canvas.set(dot, 2, color);
        if (Math.abs(dot - pos) < 1.5) canvas.set(dot, 1, color);
      }
    }
    put(INDENT, 1, SOURCE, colors.accent);
    put(wireX + WIRE_CELLS, 1, "▸", colors.accent);
    put(wireX + WIRE_CELLS + 2, 1, "○", colors.border);
    put(INDENT + 6, 2, "pushing…", colors.dim);
  } else {
    if (motion.wasRunning) motion.head.to(WIRE_DOTS);
    motion.wasRunning = false;
    // The fill rides a spring to the end of the wire; behind its head the wire settles to success.
    const head = motion.head.update(frame);
    for (let cell = 0; cell < WIRE_CELLS; cell++) {
      const behind = head - (cell * 2 + 1);
      const color = behind <= 0 ? colors.border : mix(colors.accent, colors.success, Math.min(1, behind / 4));
      canvas.set(cell * 2, 2, color);
      canvas.set(cell * 2 + 1, 2, color);
    }
    const arrived = head >= WIRE_DOTS - 0.5;
    if (arrived && motion.tip.target === 0) motion.tip.to(1);
    const tip = motion.tip.update(frame);
    put(INDENT, 1, SOURCE, colors.border);
    put(wireX + WIRE_CELLS, 1, "▸", arrived ? colors.success : colors.border);
    put(wireX + WIRE_CELLS + 2, 1, tip > 0 ? "●" : "○", tip > 0 ? mix(colors.accent, colors.success, tip) : colors.border);
    put(INDENT + 6, 2, `${outcome?.range ? `${outcome.range} · ` : ""}${outcome?.note ?? "fast-forward"}`, colors.dim);
  }
  tui.drawCanvas(frame, { x: wireX, y: 1, columns: WIRE_CELLS, rows: 1 }, canvas);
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
          tip: paint.tui.createTransition(0, { duration: 200 }),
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
