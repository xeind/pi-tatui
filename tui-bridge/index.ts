// tui-bridge: draws with Vercel Labs' tui (cells, braille canvas, springs) inside pi. The API other
// extensions call is in widget.ts; this extension adds /tui, a gallery that tests it on pi-display's
// own animations.
//
// /tui toggles the gallery above the editor. Each running-row wave shows twice: as pi-display
// draws it, and through tui's canvas, where a spring eases its height down to a resting floor and
// back every few seconds (what a finished row could do instead of stopping in one frame). Below
// them, a comet drawn with Codixel (sprites/comet-16x4.png), in blocks and in braille, in the
// theme's colours, and a meter that a transition fills. A second column shows the breathing waves:
// each agent role's rail and each thinking level's strip, in braille dots.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import { rowWave, waveGlyphs } from "../pi-display/compact-tool-rows/wave-format.ts";
import { waveCells } from "../pi-display/compact-tool-rows/format.ts";
import { ROLE_WAVES, THINKING_WAVES, breathingGlyphs } from "../pi-display/compact-tool-rows/breathing-waves.ts";
import { registerGitPush } from "./git-push.ts";
import { registerMeters } from "./meters.ts";
import { registerSweep } from "./sweep.ts";
import { type Paint, type Pixels, type TuiWidget, drawPixels, mix, readSheet, tuiWidget } from "./widget.ts";

const WIDGET = "tui-bridge-gallery";
const LABEL = 22;
const CELLS = 3;
/** Where the breathing waves start: a second column, right of the row waves and the comet. */
const BREATHING_X = 57;
const BREATHING_LABEL = 12;
const COMET = fileURLToPath(new URL("./sprites/comet-16x4.png", import.meta.url));

const KINDS: [string, string, string?][] = [
  ["run, build", "command", "run"],
  ["test", "command", "test"],
  ["push, gh pr", "command", "push"],
  ["pull, fetch, web", "command", "pull"],
  ["commit, branch", "command", "commit"],
  ["read, find, edit", "file"],
];

/** The dot rows lit in each of a braille glyph's two columns, 0 the top. */
function dotRows(glyph: string): [number[], number[]] {
  const bits = (glyph.codePointAt(0) ?? 0x2800) - 0x2800;
  const left = [0x01, 0x02, 0x04, 0x40];
  const right = [0x08, 0x10, 0x20, 0x80];
  return [[0, 1, 2, 3].filter((row) => bits & left[row]), [0, 1, 2, 3].filter((row) => bits & right[row])];
}

/** The glyphs pi-display draws for a kind of work at `now`. */
function rowGlyphs(kind: string, verb: string | undefined, now: number): { glyph: string; crest: number }[] {
  const wave = rowWave(kind, verb);
  return wave ? waveGlyphs(wave.shape, CELLS, now, wave.reverse) : waveCells(now, CELLS);
}

function gallery(paint: Paint, height: ReturnType<Paint["tui"]["createSpring"]>, fill: ReturnType<Paint["tui"]["createTransition"]>, comet: Pixels[] | undefined): void {
  const { tui, frame, colors } = paint;
  const now = Date.now();
  const text = (y: number, value: string, color = colors.dim) => tui.text(frame, 1, y, value, { fg: `#${color.toString(16).padStart(6, "0")}` });
  const crestColor = (crest: number) => mix(colors.dim, colors.accent, 0.45 + 0.55 * crest);

  // Rest for 1.5 s in every 4 s: the spring carries the wave down to its floor and back up.
  height.to(now % 4000 < 2500 ? 1 : 0);
  height.update(frame);
  text(0, "wave".padEnd(LABEL) + "pi-display  tui canvas + spring", colors.muted);
  KINDS.forEach(([label, kind, verb], index) => {
    const y = index + 1;
    text(y, label.padEnd(LABEL));
    const glyphs = rowGlyphs(kind, verb, now);
    glyphs.forEach(({ glyph, crest }, cell) => tui.text(frame, 1 + LABEL + cell, y, glyph, { fg: `#${crestColor(crest).toString(16).padStart(6, "0")}` }));
    const canvas = tui.createCanvas("braille");
    canvas.resize(CELLS, 1);
    glyphs.forEach(({ glyph }, cell) => {
      dotRows(glyph).forEach((rows, half) => {
        for (const row of rows) {
          const lifted = 3 - Math.round((3 - row) * height.value);
          canvas.set(cell * 2 + half, lifted, crestColor((3 - lifted) / 3));
        }
      });
    });
    tui.drawCanvas(frame, { x: 1 + LABEL + 12, y, columns: CELLS, rows: 1 }, canvas);
  });

  const top = KINDS.length + 2;
  text(top, "codixel comet".padEnd(LABEL) + "blocks, 16x4 px", colors.muted);
  text(top + 3, "codixel comet".padEnd(LABEL) + "braille, same frames", colors.muted);
  if (comet) {
    const pixels = comet[Math.floor(now / 50) % comet.length];
    drawPixels(paint, pixels, "blocks", { x: 1 + LABEL, y: top + 1, tint: [colors.border, colors.accent] });
    drawPixels(paint, pixels, "braille", { x: 1 + LABEL, y: top + 4, tint: [colors.border, colors.accent] });
  } else text(top + 1, `${" ".repeat(LABEL)}no sprite: run sprites/make_comet_sprite.cjs`, colors.warning);

  // A step every 0.8 s, eased by a 600 ms transition: a real progress bar, such as a push's.
  const step = Math.floor(now / 800) % 9;
  if (step === 0 && fill.target === 1) fill.set(0);
  fill.to(step / 8);
  fill.update(frame);
  text(top + 6, "meter + transition".padEnd(LABEL));
  tui.drawMeter(frame, { x: 1 + LABEL, y: top + 6, columns: 16, rows: 1 }, fill.value);
  // The breathing waves pi-display draws: each agent role's 4-cell rail and each thinking level's strip.
  const at = now / 1000;
  const dots = (x: number, y: number, glyphs: { glyph: string; crest: number }[]) =>
    glyphs.forEach(({ glyph, crest }, cell) => tui.text(frame, x + cell, y, glyph, { fg: `#${mix(colors.dim, colors.accent, 0.35 + 0.65 * crest).toString(16).padStart(6, "0")}` }));
  const label = (y: number, value: string, color = colors.dim) => tui.text(frame, BREATHING_X, y, value, { fg: `#${color.toString(16).padStart(6, "0")}` });
  label(0, "agent role".padEnd(BREATHING_LABEL) + "rail", colors.muted);
  ROLE_WAVES.forEach((wave, index) => {
    label(index + 1, wave.name.padEnd(BREATHING_LABEL));
    dots(BREATHING_X + BREATHING_LABEL, index + 1, breathingGlyphs(wave, at, 4));
  });
  const levels = ROLE_WAVES.length + 1;
  label(levels, "thinking".padEnd(BREATHING_LABEL) + "strip", colors.muted);
  THINKING_WAVES.forEach((wave, index) => {
    label(levels + index + 1, wave.name.padEnd(BREATHING_LABEL));
    dots(BREATHING_X + BREATHING_LABEL, levels + index + 1, breathingGlyphs(wave, at, 10));
  });

  // The waves never rest, so the gallery asks for every frame.
  frame.animate();
}

export default function (pi: ExtensionAPI) {
  registerGitPush(pi);
  registerMeters(pi);
  registerSweep(pi);
  let shown: TuiWidget | undefined;

  const open = async (ctx: ExtensionContext) => {
    let comet: Pixels[] | undefined;
    try {
      comet = readSheet(COMET, 16);
    } catch {
      comet = undefined;
    }
    let springs: { height: ReturnType<Paint["tui"]["createSpring"]>; fill: ReturnType<Paint["tui"]["createTransition"]> } | undefined;
    shown = await tuiWidget(
      ctx,
      WIDGET,
      (paint) => {
        springs ??= { height: paint.tui.createSpring(1, { stiffness: 120, damping: 14 }), fill: paint.tui.createTransition(0, { duration: 600 }) };
        gallery(paint, springs.height, springs.fill, comet);
      },
      { rows: Math.max(KINDS.length + 9, ROLE_WAVES.length + THINKING_WAVES.length + 2) },
    );
    if (!shown) ctx.ui.notify("tui-bridge: the tui package did not load; nothing changed.", "warning");
  };

  pi.registerCommand("tui", {
    description: "Toggle the tui-bridge gallery: pi-display's waves through tui's canvas, the breathing waves, a Codixel sprite, a meter",
    handler: async (_args, ctx) => {
      if (shown) {
        shown.close();
        shown = undefined;
      } else await open(ctx);
    },
  });
  pi.on("session_shutdown", () => {
    shown?.close();
    shown = undefined;
  });
}
