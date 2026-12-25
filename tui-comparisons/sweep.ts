// /tui-sweep: a running row's sweep drawn two ways, one above the other: pi-tatui's shimmer() (pi-tui
// strings), which rows draw until tui has loaded and for text tui cannot hold, and the same band
// painted into tui cells and turned into a line by the bridge, which rows draw otherwise. Both cut the text the same way and take the band's timing and colours from
// pi-tatui, so only the drawing path differs. pi-tatui is imported, never changed.
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { blend, rowTheme, shimmer, truncatePlain } from "../compact-tool-rows/drawing.ts";
import { SHIMMER_STEPS } from "../compact-tool-rows/format.ts";
import { runFrames, stopFrames } from "../compact-tool-rows/frame-clock.ts";
import { loadTui } from "../tui-bridge/paint-frame.ts";
import { tuiSweep } from "../tui-bridge/sweep-line.ts";

const WIDGET = "tui-bridge-sweep";
/** Each row's label column. */
const LABEL = 11;
/** Commands as running rows show them: plain ASCII, then wide characters and an emoji. */
export const SWEEP_SAMPLES = [
  "npm test -- --runInBand pi/packages/pi-tatui/tests/compact-tool-rows.test.ts",
  "rg -n 'currentAction|truncateToWidth\\(' subagent-tree.ts · 読み込み中 📦 ビルド",
];

/** Each band level's colour, dim to accent, mixed as shimmer() mixes them, once per theme. */
const levelColors = new WeakMap<Theme, Color[]>();
function bandColors(theme: Theme): Color[] {
  let colors = levelColors.get(theme);
  if (!colors) {
    const { dim, accent } = theme.colors;
    colors = Array.from({ length: SHIMMER_STEPS + 1 }, (_, level) => blend(dim, accent, level / SHIMMER_STEPS));
    levelColors.set(theme, colors);
  }
  return colors;
}

/** The fallback path: the text cut to `width`, then shimmer(). */
export function sweepWithShimmer(text: string, width: number, now: number, theme: Theme): string {
  return shimmer(truncatePlain(text, width), now, theme);
}

/** The tui path: the same cut text through tuiSweep, the painter pi-tatui calls. Throws before tui has loaded. */
export function sweepWithTui(text: string, width: number, now: number, theme: Theme): string {
  const line = tuiSweep(truncatePlain(text, width), now, bandColors(theme), theme.getColorMode());
  if (line === undefined) throw new Error("tui has not loaded");
  return visibleWidth(line) > width ? truncateToWidth(line, width, "") : line;
}

/** The widget's lines at `width`: a heading, then each sample swept both ways. */
export function sweepLines(width: number, now: number, rawTheme: Theme): string[] {
  const theme = rowTheme(rawTheme);
  const room = Math.max(1, width - LABEL - 1);
  const label = (text: string) => theme.fg("muted", ` ${text.padEnd(LABEL - 1)}`);
  const lines = [truncateToWidth(theme.fg("muted", " running-row sweep · /tui-sweep closes"), width, "")];
  for (const text of SWEEP_SAMPLES) {
    lines.push(truncateToWidth(`${label("shimmer()")} ${sweepWithShimmer(text, room, now, theme)}`, width, ""));
    lines.push(truncateToWidth(`${label("tui cells")} ${sweepWithTui(text, room, now, theme)}`, width, ""));
  }
  return lines;
}

export function registerSweep(pi: ExtensionAPI): void {
  let close: (() => void) | undefined;

  const open = async (ctx: ExtensionContext) => {
    if (!(await loadTui())) {
      ctx.ui.notify("tui-bridge: the tui package did not load; nothing changed.", "warning");
      return;
    }
    const owner = {};
    let requestRender: (() => void) | undefined;
    close = () => {
      stopFrames(owner);
      requestRender = undefined;
      ctx.ui.setWidget(WIDGET, undefined);
      close = undefined;
    };
    ctx.ui.setWidget(WIDGET, (piTui, theme) => {
      requestRender = () => piTui.requestRender();
      return {
        invalidate() {},
        render: (width: number) => sweepLines(width, Date.now(), theme),
        dispose: () => stopFrames(owner),
      };
    });
    // The band never rests for long, so it takes every frame of the shared clock while open.
    runFrames(owner, () => {
      requestRender?.();
      return requestRender !== undefined;
    });
  };

  pi.registerCommand("tui-sweep", {
    description: "Toggle a running row's sweep drawn two ways: pi-tatui's shimmer() and tui cells",
    handler: async (_args, ctx) => {
      if (close) close();
      else await open(ctx);
    },
  });
  pi.on("session_shutdown", () => close?.());
}
