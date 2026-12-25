// /tui-meters: small visuals drawn with tui, on fake data, so the user can judge whether pi-tatui
// wants them. One widget, three rows:
// - context: a usage bar (e.g. 298K/1.0M) that turns the theme's warning colour past 60%;
// - output: lines a second of command output over the last 20 s, as a sparkline;
// - model: tokens a second while a model streams, as a meter; "idle" otherwise.
//
// The fake feed is a function of the clock second, on a 40 s loop: 10 s streaming, output for 12 s,
// then quiet. A one-second check redraws only when a value changes; a transition (250 ms) eases each
// bar to its new value on the shared frame clock. Once the sparkline has drained, nothing draws.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Paint, type TuiWidget, tuiWidget } from "./widget.ts";

const WIDGET = "tui-bridge-meters";
const CYCLE_S = 40;
const STREAM_S = 10;
const OUTPUT_FROM_S = 2;
const OUTPUT_TO_S = 14;
const HISTORY_S = 20;
const LIMIT = 1_000_000;
const WARN_SHARE = 0.6;
/** The tokens a second at a full meter, and the lines a second at a full sparkline bar. */
const TPS_MAX = 120;
const LINES_MAX = 30;
const EASE_MS = 250;
/** Label column, value column and the widest bar; below MIN_BAR columns a row shows its value only. */
const LABEL = 9;
const VALUE = 14;
const MAX_BAR = 32;
const MIN_BAR = 4;

export type Sample = { used: number; limit: number; lines: number[]; tps: number | undefined };

/** A repeatable number from 0 to 1 for second `s`. */
const noise = (s: number) => {
  const x = Math.sin(s * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

function linesAt(s: number): number {
  const p = ((s % CYCLE_S) + CYCLE_S) % CYCLE_S;
  return p >= OUTPUT_FROM_S && p < OUTPUT_TO_S ? Math.round(4 + 26 * noise(s + 7)) : 0;
}

/** The fake feed at clock second `s`. */
export function sampleAt(s: number): Sample {
  const p = ((s % CYCLE_S) + CYCLE_S) % CYCLE_S;
  return {
    used: 298_000 + 40_000 * Math.min(p, STREAM_S),
    limit: LIMIT,
    lines: Array.from({ length: HISTORY_S }, (_, i) => linesAt(s - HISTORY_S + 1 + i)),
    tps: p < STREAM_S ? Math.round(45 + 35 * noise(s)) : undefined,
  };
}

const sampleKey = (sample: Sample) => `${sample.used}|${sample.tps}|${sample.lines.join()}`;
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}K`);
const hex = (color: number): `#${string}` => `#${color.toString(16).padStart(6, "0")}`;

type Motion = { context: ReturnType<Paint["tui"]["createTransition"]>; tps: ReturnType<Paint["tui"]["createTransition"]> };

function drawMeters(paint: Paint, motion: Motion, sample: Sample): void {
  const { tui, frame, columns, colors } = paint;
  const put = (x: number, y: number, value: string, color: number) => tui.text(frame, x, y, value, { fg: hex(color) });
  const showLabel = columns >= LABEL + MIN_BAR + VALUE;
  const barX = showLabel ? 1 + LABEL : 0;
  const bar = Math.min(MAX_BAR, columns - barX - 1 - VALUE);
  const valueX = bar >= MIN_BAR ? barX + bar + 1 : barX;
  const row = (y: number, label: string) => showLabel && put(1, y, label, colors.dim);

  put(1, 0, "meters · fake feed · /tui-meters closes", colors.muted);

  const share = sample.used / sample.limit;
  const warn = share > WARN_SHARE;
  if (motion.context.target !== share) motion.context.to(share);
  const shown = motion.context.update(frame);
  row(1, "context");
  if (bar >= MIN_BAR) tui.drawMeter(frame, { x: barX, y: 1, columns: bar, rows: 1 }, shown, { style: { fg: hex(warn ? colors.warning : colors.accent) }, track: { fg: hex(colors.border) } });
  put(valueX, 1, `${tokens(sample.used)}/${tokens(sample.limit)} ${Math.round(share * 100)}%`, warn ? colors.warning : colors.dim);

  const now = sample.lines[sample.lines.length - 1] ?? 0;
  row(2, "output");
  if (bar >= MIN_BAR) {
    const spark = Math.min(HISTORY_S, bar);
    put(barX, 2, "▁".repeat(spark), colors.border);
    tui.drawSparkline(frame, { x: barX, y: 2, columns: spark, rows: 1 }, sample.lines, { min: 0, max: LINES_MAX, style: { fg: hex(colors.accent) } });
  }
  put(valueX, 2, `${now} lines/s`, now > 0 ? colors.dim : colors.border);

  if (motion.tps.target !== (sample.tps ?? 0)) motion.tps.to(sample.tps ?? 0);
  const rate = motion.tps.update(frame);
  row(3, "model");
  if (bar >= MIN_BAR) tui.drawMeter(frame, { x: barX, y: 3, columns: bar, rows: 1 }, rate / TPS_MAX, { style: { fg: hex(colors.accent) }, track: { fg: hex(colors.border) } });
  put(valueX, 3, sample.tps === undefined ? "idle" : `${sample.tps} tok/s`, sample.tps === undefined ? colors.border : colors.dim);
}

export function registerMeters(pi: ExtensionAPI): void {
  let shown: TuiWidget | undefined;
  let feed: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    clearTimeout(feed);
    feed = undefined;
    shown?.close();
    shown = undefined;
  };

  const open = async (ctx: ExtensionContext) => {
    let motion: Motion | undefined;
    shown = await tuiWidget(
      ctx,
      WIDGET,
      (paint) => {
        const sample = sampleAt(Math.floor(Date.now() / 1000));
        // The first frame starts at the value; later changes ease.
        motion ??= {
          context: paint.tui.createTransition(sample.used / sample.limit, { duration: EASE_MS }),
          tps: paint.tui.createTransition(sample.tps ?? 0, { duration: EASE_MS }),
        };
        drawMeters(paint, motion, sample);
      },
      { rows: 4, onClose: close },
    );
    if (!shown) {
      ctx.ui.notify("tui-bridge: the tui package did not load; nothing changed.", "warning");
      return;
    }
    // The fake feed: each second, a redraw only if the sample changed.
    let last = sampleKey(sampleAt(Math.floor(Date.now() / 1000)));
    const tick = () => {
      const key = sampleKey(sampleAt(Math.floor(Date.now() / 1000)));
      if (key !== last) shown?.redraw();
      last = key;
      feed = setTimeout(tick, 1000 - (Date.now() % 1000));
    };
    feed = setTimeout(tick, 1000 - (Date.now() % 1000));
  };

  pi.registerCommand("tui-meters", {
    description: "Toggle a demo of tui meters on fake data: context usage, command output rate, model tokens a second",
    handler: async (_args, ctx) => {
      if (shown) close();
      else await open(ctx);
    },
  });
  pi.on("session_shutdown", close);
}
