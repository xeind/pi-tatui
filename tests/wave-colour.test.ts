// The "own hue" ramp of a wave's cells (option A of lab/animation-demos/colour_wave_preview.ts).
// Run: node --import ./tests/harness/register.mjs --test tests/wave-colour.test.ts   (from pi-display/)
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Rgb, WAVE_LEVELS, ownHueRamp, ownHueStops, waveLevel } from "../compact-tool-rows/wave-colour.ts";

const hex = (value: string): Rgb => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
/** nightingale's wave colours: accent, mdLink, warning, muted (writing), the thinking levels, and a near-white grey as pi reads text. */
const BASES: Record<string, Rgb> = {
  accent: hex("#85a8da"),
  muted: hex("#c8c093"),
  mdLink: hex("#7cd0bf"),
  warning: hex("#ff9e3b"),
  thinkingLow: hex("#658594"),
  thinkingMedium: hex("#85a8da"),
  thinkingHigh: hex("#d27e99"),
  thinkingXhigh: hex("#a584c0"),
  text: [229, 229, 231],
};
/** A dark terminal background; nightingale leaves the background to the terminal, so this one is assumed. */
const BACKGROUND = hex("#1f1f28");

const lightness = ([r, g, b]: Rgb) => (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
function hue([r, g, b]: Rgb): number {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const chroma = max - Math.min(R, G, B);
  const sector = max === R ? ((G - B) / chroma) % 6 : max === G ? (B - R) / chroma + 2 : (R - G) / chroma + 4;
  return (sector * 60 + 360) % 360;
}
const arc = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("the ramp has a level for each eighth of a cell's height, from the bottom row to the crest", () => {
  for (const base of Object.values(BASES)) assert.equal(ownHueRamp(base).length, WAVE_LEVELS + 1);
  assert.equal(waveLevel(0), 0);
  assert.equal(waveLevel(1), WAVE_LEVELS);
  assert.equal(waveLevel(0.5), WAVE_LEVELS / 2);
  assert.equal(waveLevel(-1), 0);
  assert.equal(waveLevel(2), WAVE_LEVELS);
});

test("no step is darker than the one below it, and the crest is lighter than the bottom row", () => {
  for (const [name, base] of Object.entries(BASES)) {
    const stops = ownHueStops(base);
    for (let i = 1; i < stops.length; i++) assert.ok(lightness(stops[i]) >= lightness(stops[i - 1]), `${name}: step ${i} is darker than step ${i - 1}`);
    assert.ok(lightness(stops[stops.length - 1]) > lightness(stops[0]) + 0.1, `${name}: the ramp is flat`);
  }
  // A colour lighter than the usual ceiling (text, 0.90) keeps its lightness above the base, never below.
  const [, at, above] = ownHueStops(BASES.text);
  assert.ok(lightness(above) >= lightness(at));
});

test("below the base the hue turns toward blue, above it toward yellow; a grey keeps its hue", () => {
  for (const [name, base] of Object.entries(BASES)) {
    const [below, at, , top] = ownHueStops(base);
    if (name === "text") {
      // A near grey: lightness moves; the hue may wander a little in rounding, the saturation stays near none.
      for (const stop of [below, top]) assert.ok(Math.max(...stop) - Math.min(...stop) <= 4, `text: ${stop} is no longer grey`);
      continue;
    }
    assert.ok(arc(hue(below), 230) < arc(hue(at), 230), `${name}: the step below does not turn toward blue`);
    assert.ok(arc(hue(top), 55) < arc(hue(at), 55), `${name}: the top step does not turn toward yellow`);
  }
});

test("the ramp starts one step below its colour, not two: a flat bottom row stands out more than in the preview", () => {
  for (const [name, base] of Object.entries(BASES)) {
    const bottom = ownHueRamp(base)[0];
    assert.ok(Math.abs(lightness(bottom) - (lightness(base) - 0.11)) < 0.02, `${name}: the bottom is ${lightness(bottom).toFixed(2)}, base ${lightness(base).toFixed(2)}`);
    const [preview] = ownHueStops(base, [-2]);
    assert.ok(contrast(bottom, BACKGROUND) > contrast(preview, BACKGROUND) * 1.2, `${name}: the bottom row has ${contrast(bottom, BACKGROUND).toFixed(2)}:1 on #1f1f28, the preview's ${contrast(preview, BACKGROUND).toFixed(2)}:1`);
  }
});
