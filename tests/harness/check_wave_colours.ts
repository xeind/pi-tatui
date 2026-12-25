// Check the waves' colours, option A of lab/animation-demos/colour_wave_preview.ts ("own hue"), in
// three themes: nightingale in truecolor, nightingale in 256 colours, and pi's `system` theme.
//   - Every wave's token (accent: running rows and subagent rails; mdLink, the thinking levels, muted
//     for writing, accent: the border states; warning: the waiting ekg) is drawn cell by cell over 3 s.
//     In nightingale every one of them ramps, the writing wave's muted included.
//   - Where pi writes the token as the exact code of its colour, each cell takes the ramp step of its
//     height, computed here from ownHueRamp(); a flat bottom row takes the lowest step, one step below
//     the colour. In 256 colours every code is 38;5;n and each ramp keeps at least 3 indices.
//   - Elsewhere (a palette index, a faint grey, the terminal's default colour, as in the system theme)
//     every cell carries the code the theme itself writes for the token.
//   - The running row's wave (wideStatusGlyph) draws the accent ramp the same way.
//   - After a theme switch every mixed colour is the new theme's.
// Usage, from this folder: node --import ./register.mjs check_wave_colours.ts
import { foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { breathe, emphasisColor, heatText, rowTheme, shimmer, waveCellsText, wideStatusGlyph } from "../../compact-tool-rows/drawing.ts";
import { THINKING_WAVES, breathingGlyphs } from "../../compact-tool-rows/breathing-waves.ts";
import { WAVE_SHAPES, waveGlyphs } from "../../compact-tool-rows/wave-format.ts";
import { WAVE_LEVELS, ownHueRamp, waveLevel } from "../../compact-tool-rows/wave-colour.ts";
import { drawConfetti } from "../../compact-tool-rows/chat-animation/particles.ts";
import { PI_THEME } from "./pi-release.mjs";

const { getThemeByName, initTheme, loadThemeFromPath, setTheme, theme: liveTheme } = await import(
  PI_THEME
);
initTheme("nightingale");
const NIGHTINGALE = new URL("./fixture-agent/themes/nightingale.json", import.meta.url).pathname;
const THEMES: [string, Theme][] = [
  ["nightingale truecolor", loadThemeFromPath(NIGHTINGALE, "truecolor")],
  ["nightingale 256 colours", loadThemeFromPath(NIGHTINGALE, "256color")],
  ["system", getThemeByName("system")],
];
const TOKENS: ThemeColor[] = ["accent", "mdLink", "warning", "muted", "thinkingLow", "thinkingMedium", "thinkingHigh", "thinkingXhigh"];

const SGR = /\x1b\[[0-9;:]*m/g;
/** Each visible character with the colour code in force where it is drawn. */
function inked(line: string): { glyph: string; code: string }[] {
  const out: { glyph: string; code: string }[] = [];
  let code = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    if (part.startsWith("\x1b[")) code = part === "\x1b[39m" || part === "\x1b[0m" ? (part === "\x1b[39m" && code === "" ? part : "") : /^\x1b\[(?:38|3\d)[;m]/.test(part) ? part : code;
    else for (const glyph of part) out.push({ glyph, code });
  }
  return out;
}
const opening = (styled: string) => styled.slice(0, styled.indexOf("\0"));

const failures: string[] = [];
const report: string[] = [];
const cellsAt = (t: number) => [
  ...waveGlyphs(WAVE_SHAPES.findIndex((s) => s.name === "comet"), 6, t * 1000),
  ...breathingGlyphs(THINKING_WAVES[1], t, 10),
  // A flat bottom row.
  ...waveGlyphs(0, 2, 0).map(({ glyph }) => ({ glyph, crest: 0 })),
];

for (const [name, raw] of THEMES) {
  const theme = rowTheme(raw);
  const mode = theme.getColorMode();
  const ramped: string[] = [];
  const own: string[] = [];
  for (const token of TOKENS) {
    const color = (theme.colors as Record<string, ReturnType<typeof rgbColor> | undefined>)[token];
    if (!color) continue;
    const themeCode = opening(theme.fg(token, "\0"));
    const exact = color.kind !== "indexed" && themeCode === foregroundAnsi(color, mode);
    const ramp = exact && color.kind === "rgb" ? ownHueRamp([color.r, color.g, color.b].map(Math.round) as [number, number, number]).map(([r, g, b]) => foregroundAnsi(rgbColor(r, g, b), mode)) : undefined;
    const seen = new Set<string>();
    for (let t = 0; t < 3; t += 0.04) {
      const cells = cellsAt(t);
      const drawn = inked(waveCellsText(cells, theme, token));
      if (drawn.map(({ glyph }) => glyph).join("") !== cells.map(({ glyph }) => glyph).join("")) failures.push(`${name} ${token}: the glyphs changed`);
      if (drawn.some(({ code }) => code === "") && themeCode !== "") failures.push(`${name} ${token}: a cell has no colour`);
      drawn.forEach(({ code }, i) => {
        seen.add(code);
        const want = ramp ? ramp[waveLevel(cells[i].crest)] : themeCode;
        if (!ramp && !code.startsWith(themeCode.replace(/\x1b\[2m$/, ""))) failures.push(`${name} ${token}: cell ${i} is ${JSON.stringify(code)}, the theme writes ${JSON.stringify(themeCode)}`);
        if (ramp && code !== want) failures.push(`${name} ${token}: cell ${i} at height ${cells[i].crest.toFixed(2)} is ${JSON.stringify(code)}, want ${JSON.stringify(want)}`);
        if (mode === "256color" && ramp && !/^\x1b\[38;5;\d+m$/.test(code)) failures.push(`${name} ${token}: ${JSON.stringify(code)} is not a 256-colour code`);
      });
    }
    if (!ramp && name.startsWith("nightingale")) failures.push(`${name} ${token}: the wave does not ramp`);
    if (ramp && mode === "256color" && new Set(ramp).size < 3) failures.push(`${name} ${token}: the ramp keeps only ${new Set(ramp).size} indices`);
    if (ramp && waveLevel(0) !== 0) failures.push(`${name}: a flat bottom row is not the lowest step`);
    (ramp ? ramped : own).push(ramp ? `${token} ${new Set(ramp).size}` : token);
  }
  // The running row's wave: accent's ramp, cell by cell.
  const accent = theme.colors.accent;
  const accentCode = opening(theme.fg("accent", "\0"));
  const rowRamp = accent.kind === "rgb" && accentCode === foregroundAnsi(accent, mode) ? ownHueRamp([accent.r, accent.g, accent.b].map(Math.round) as [number, number, number]).map(([r, g, b]) => foregroundAnsi(rgbColor(r, g, b), mode)) : undefined;
  const realNow = Date.now;
  for (let ms = 0; ms < 3_000; ms += 40) {
    Date.now = () => ms;
    const wave = { shape: 2, reverse: false };
    const drawn = inked(wideStatusGlyph("running", theme, false, 0, 0, wave));
    const cells = waveGlyphs(wave.shape, drawn.length, ms);
    drawn.forEach(({ code }, i) => {
      const want = rowRamp ? rowRamp[waveLevel(cells[i].crest)] : accentCode;
      if (rowRamp ? code !== want : !code.startsWith(accentCode)) failures.push(`${name} running row at ${ms} ms: cell ${i} is ${JSON.stringify(code)}, want ${JSON.stringify(want)}`);
    });
  }
  Date.now = realNow;
  report.push(`${name}: ramped ${ramped.join(", ") || "none"}; the theme's own code for ${own.join(", ") || "none"}`);
}

// pi hands every row one theme object, and /theme changes the colours inside it: what is mixed from them changes with it.
const mixed: [string, (theme: Theme) => unknown][] = [
  ["a slow call's duration", (theme) => heatText("90s", 90_000, theme)],
  ["emphasis", (theme) => emphasisColor(theme)],
  ["breathing text", (theme) => breathe("npm test", 500, theme, false)],
  ["the sweep", (theme) => [0, 300, 600, 900, 1_200].map((at) => shimmer("npm test", at, theme))],
  ["confetti", (theme) => drawConfetti(7, 400, 60, theme)],
];
setTheme("dark");
for (const [, draw] of mixed) draw(liveTheme);
setTheme("light");
for (const [what, draw] of mixed) {
  if (JSON.stringify(draw(liveTheme)) !== JSON.stringify(draw(getThemeByName("light")))) failures.push(`${what} keeps the old theme's colours after a switch`);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
for (const line of report) console.log(`  ${line}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · wave colours in 3 themes, ${TOKENS.length} tokens and the running row, ${WAVE_LEVELS + 1} levels a ramp`);
process.exit(failures.length ? 1 : 0);
