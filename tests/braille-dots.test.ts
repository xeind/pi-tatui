import { test } from "node:test";
import assert from "node:assert/strict";
import { brailleGlyphs, loadBrailleCanvas } from "../compact-tool-rows/braille-dots.ts";
import { loadedTui } from "../../tui-bridge/paint-frame.ts";
import { ROLE_WAVES, THINKING_WAVES, breathingGlyphs } from "../compact-tool-rows/breathing-waves.ts";
import { WAVE_SHAPES, flatWave, waveGlyphs } from "../compact-tool-rows/wave-format.ts";
import { waveCells } from "../compact-tool-rows/format.ts";

/** Every wave pi-display draws in braille, over 6 s at 40 ms, as one string per wave. */
function everyWave(): string[] {
  const films: string[] = [];
  const film = (frame: (ms: number) => { glyph: string }[]) => {
    let out = "";
    for (let ms = 0; ms < 6_000; ms += 40) out += frame(ms).map((cell) => cell.glyph).join("") + " ";
    films.push(out);
  };
  for (const wave of [...ROLE_WAVES, ...THINKING_WAVES]) for (const cells of [4, 8, 10]) film((ms) => breathingGlyphs(wave, ms / 1000, cells));
  for (let shape = 0; shape < WAVE_SHAPES.length; shape++) for (const reverse of [false, true]) film((ms) => waveGlyphs(shape, 3, ms, reverse));
  film((ms) => waveCells(ms, 3));
  films.push(flatWave(4));
  return films;
}

test("tui's braille canvas draws every wave glyph for glyph as the hand packing did", async () => {
  assert.equal(loadedTui(), undefined, "tui must not be loaded before the hand-packed frames are taken");
  const byHand = everyWave();
  const patterns = Array.from({ length: 256 }, (_, bits) => brailleGlyphs([bits & 15, bits >> 4])[0]);
  await loadBrailleCanvas();
  assert.ok(loadedTui(), "tui did not load: run npm install in pi/packages/tui-bridge");
  assert.deepEqual(everyWave(), byHand);
  assert.deepEqual(Array.from({ length: 256 }, (_, bits) => brailleGlyphs([bits & 15, bits >> 4])[0]), patterns);
});

test("a cell with no dots is a blank braille glyph, by hand and through tui", async () => {
  await loadBrailleCanvas();
  assert.deepEqual(brailleGlyphs([0, 0, 0b1000, 0]), ["⠀", "⡀"]);
});
