// Confetti (chat-animation-tool-brief.md, Next b): braille particles on a Stage fx layer, run only on
// request through /confetti. Checked on a fake clock, through the entry renderer pi-tatui registers:
//   - confettiDots is seeded: the same seed gives the same dots, another seed other dots, and from
//     2500 ms on there are none;
//   - /confetti appends one confetti entry with a seed, and confetti is not a kind the model may ask for;
//   - the same seed draws byte-identical frames, with tui's braille canvas and with the hand-packed
//     fallback;
//   - the burst: corner cannons fire inward and up, a radial burst goes every way, drag slows the
//     cannons, braille flakes take at least 5 pixel shapes, each lives 1.8 to 2.45 s, and a quadrant
//     and half-block layer is seeded, bounded, bold when flat and dimmed when edge-on or fading;
//   - every row fits its width, 8 to 160 columns, at most CONFETTI_ROWS (6) rows, and from 2500 ms on the entry holds
//     one still caption row;
//   - the shared frame clock stops once it has played;
//   - one frame at 160 columns costs under 8 ms at p95.
// Usage, from this folder: node --import ./register.mjs check_confetti.ts
import { performance } from "node:perf_hooks";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { CONFETTI_ENTRY, registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import { CONFETTI_MS, CONFETTI_ROWS, PIXEL_GLYPHS, confettiDots, confettiParticles, confettiPixels, particleAt } from "../../compact-tool-rows/chat-animation/particles.ts";
import { KINDS } from "../../compact-tool-rows/chat-animation/spec.ts";
import { drawAnimation } from "../../compact-tool-rows/chat-animation/draw.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";
import { loadTui, loadedTui } from "../../tui-bridge/paint-frame.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
// The in-chat entry is what /confetti draws when the screen fx patch is off; check_screen_fx.ts checks the rest.
process.env.PI_TATUI_SAFE = "1";
let clock = 1_000_000_000_000;
Date.now = () => clock;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(clockFrames(), Date.now());

type Renderer = (entry: { customType: string; timestamp: string; data?: unknown }, options: object, theme: unknown) => { render(width: number): string[]; invalidate(): void };
const renderers = new Map<string, Renderer>();
const commands = new Map<string, { handler: (args: string, ctx: unknown) => unknown }>();
const appended: { customType: string; data: unknown }[] = [];
const handlers = new Map<string, Function[]>();
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  registerEntryRenderer: (customType: string, renderer: Renderer) => renderers.set(customType, renderer),
  registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => unknown }) => commands.set(name, command),
  appendEntry: (customType: string, data: unknown) => appended.push({ customType, data }),
};
let redraws = 0;
const ui = { theme, setWidget: (_key: string, factory?: (tui: object) => unknown) => factory?.({ requestRender: () => redraws++ }) };
registerChatAnimations(pi as never);
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");

// The dots alone.
const same = JSON.stringify(confettiDots(7, 600, 80, 4)) === JSON.stringify(confettiDots(7, 600, 80, 4));
if (!same) failures.push("confettiDots: the same seed gave other dots");
if (JSON.stringify(confettiDots(7, 600, 80, 4)) === JSON.stringify(confettiDots(8, 600, 80, 4))) failures.push("confettiDots: seeds 7 and 8 gave the same dots");
if (confettiDots(7, 600, 80, 4).length < 10) failures.push(`confettiDots: only ${confettiDots(7, 600, 80, 4).length} dots at 600 ms`);
for (let columns = 8; columns <= 160; columns++) {
  for (const t of [CONFETTI_MS, CONFETTI_MS + 1, 60_000]) if (confettiDots(columns, t, columns, 4).length) failures.push(`confettiDots: dots at ${t} ms, ${columns} columns`);
  for (let t = 0; t < CONFETTI_MS; t += 100) {
    for (const { x, y } of confettiDots(columns, t, columns, 4)) {
      if (x < 0 || x >= 2 * columns || y < 0 || y >= 16 || !Number.isInteger(x) || !Number.isInteger(y)) failures.push(`confettiDots: dot (${x}, ${y}) off a ${columns}x4 stage`);
    }
  }
}

// The burst.
if (CONFETTI_ROWS !== 6) failures.push(`CONFETTI_ROWS is ${CONFETTI_ROWS}, not 6`);
{
  const particles = confettiParticles(11, 160, 6);
  const from = (origin: string) => particles.filter((p) => p.origin === origin);
  if (!from("left").length || !from("right").length || !from("radial").length) failures.push(`origins: ${["left", "right", "radial"].map((o) => `${o} ${from(o).length}`).join(", ")}`);
  if (from("left").some((p) => !(p.vx > 0 && p.vy < 0))) failures.push("a left cannon flake does not fire right and up");
  if (from("right").some((p) => !(p.vx < 0 && p.vy < 0))) failures.push("a right cannon flake does not fire left and up");
  const quadrants = new Set(from("radial").map((p) => `${Math.sign(p.vx)}${Math.sign(p.vy)}`));
  if (quadrants.size < 4) failures.push(`the radial burst goes only ${[...quadrants].join(" ")}`);
  // Drag: a cannon flake covers more ground in its first 100 ms of flight than at 1 s.
  const slowed = [...from("left"), ...from("right")].filter((p) => {
    const at = (ms: number) => particleAt(p, p.delay + ms, true)!;
    return Math.abs(at(100).x - at(0).x) > Math.abs(at(1_100).x - at(1_000).x);
  });
  if (slowed.length < 0.9 * (from("left").length + from("right").length)) failures.push(`drag slowed only ${slowed.length} cannon flakes`);
  const shapes = new Set(particles.filter((p) => !p.chunk).map((p) => p.shape));
  if (shapes.size < 5) failures.push(`braille flakes take only ${shapes.size} shapes`);
  for (const p of particles) {
    if (p.life < 1_800 || p.life > 2_450 || p.delay + p.life > CONFETTI_MS) failures.push(`a flake lives ${p.life} ms from ${p.delay} ms`);
    if (particleAt(p, p.delay + p.life + 1)) failures.push("a flake shows after its life");
  }
  if (!particles.some((p) => p.chunk)) failures.push("no flake is a quadrant or half-block chunk");
}
{
  const same = JSON.stringify(confettiPixels(5, 700, 80, 6)) === JSON.stringify(confettiPixels(5, 700, 80, 6));
  if (!same) failures.push("confettiPixels: the same seed gave other pixels");
  let bold = 0;
  let dim = 0;
  for (let t = 0; t < CONFETTI_MS; t += 50) {
    for (const pixel of confettiPixels(5, t, 80, 6)) {
      if (!PIXEL_GLYPHS.includes(pixel.glyph)) failures.push(`confettiPixels: glyph ${pixel.glyph}`);
      if (pixel.x < 0 || pixel.x >= 80 || pixel.y < 0 || pixel.y >= 6) failures.push(`confettiPixels: (${pixel.x}, ${pixel.y}) off an 80x6 stage`);
      if (pixel.bold) bold++;
      if (pixel.dim) dim++;
    }
  }
  if (!confettiPixels(5, 400, 80, 6).length) failures.push("confettiPixels: none at 400 ms");
  if (!bold || !dim) failures.push(`confettiPixels: ${bold} bold, ${dim} dimmed`);
  if (confettiPixels(5, CONFETTI_MS, 80, 6).length) failures.push("confettiPixels: pixels at 2500 ms");
}

// celebrate: true on a card: confetti over it while it lands, none once it rests; none without it.
{
  const card = { kind: "card", title: "Release", rows: [{ label: "Tests", value: "412 passed" }, { label: "Size", value: "1.2 MB" }], footer: "shipped" };
  const braille = (lines: string[]) => lines.some((line) => /[⠁-⣿]/.test(plain(line)));
  const during = [300, 700, 1_100].some((t) => braille(drawAnimation({ ...card, celebrate: true } as never, t, 60, theme)));
  if (!during) failures.push("a celebrating card drew no confetti while it landed");
  if (braille(drawAnimation({ ...card, celebrate: true } as never, CONFETTI_MS, 60, theme))) failures.push("a celebrating card still has confetti at rest");
  if ([300, 700, 1_100].some((t) => braille(drawAnimation(card as never, t, 60, theme)))) failures.push("a card without celebrate drew confetti");
  const still = drawAnimation({ ...card, celebrate: true } as never, CONFETTI_MS, 60, theme).join("\n");
  if (still !== drawAnimation(card as never, 60_000, 60, theme).join("\n")) failures.push("a celebrating card rests on another frame than the plain card");
}

// The command and the entry.
if (KINDS.includes("confetti" as never)) failures.push("confetti is a kind of its own the model may ask for");
const command = commands.get("confetti");
if (!command) failures.push("no /confetti command");
await command?.handler("", { hasUI: true, ui });
const entry = appended.at(-1);
if (appended.length !== 1 || entry?.customType !== CONFETTI_ENTRY || typeof (entry.data as { seed?: unknown })?.seed !== "number") failures.push(`/confetti appended ${JSON.stringify(appended)}`);
const renderer = renderers.get(CONFETTI_ENTRY);
if (!renderer) failures.push(`no renderer for ${CONFETTI_ENTRY}`);

const viewAt = (landed: number, data: unknown = { seed: 42 }) => renderer!({ customType: CONFETTI_ENTRY, timestamp: new Date(landed).toISOString(), data }, { expanded: false }, theme);
const framesOf = (landed: number) => {
  const view = viewAt(landed);
  const frames: string[] = [];
  for (let ms = 0; ms <= CONFETTI_MS + 200; ms += 50) {
    clock = landed + ms;
    frames.push(view.render(100).join("\n"));
  }
  return frames;
};

if (renderer) {
  // Byte-identical frames for one seed, hand-packed and through tui.
  const handPacked = framesOf(clock);
  if (new Set(handPacked).size < 10) failures.push(`the confetti barely moved: ${new Set(handPacked).size} different frames`);
  if (JSON.stringify(framesOf(clock)) !== JSON.stringify(handPacked)) failures.push("the same seed drew other frames");
  await loadTui();
  if (!loadedTui()) failures.push("tui did not load");
  const throughTui = framesOf(clock);
  const differ = handPacked.findIndex((frame, i) => plain(frame) !== plain(throughTui[i]));
  if (differ >= 0) failures.push(`tui's braille drew other glyphs than the fallback at ${differ * 50} ms`);

  // Widths, rows, the still caption.
  const landed = clock;
  for (let width = 8; width <= 160; width++) {
    const view = viewAt(landed, { seed: width });
    for (let ms = 0; ms < CONFETTI_MS + 400; ms += 150) {
      clock = landed + ms;
      const lines = view.render(width);
      if (lines.length > CONFETTI_ROWS) failures.push(`width ${width}, ${ms} ms: ${lines.length} rows`);
      for (const line of lines) if (visibleWidth(line) > width) failures.push(`width ${width}, ${ms} ms: ${visibleWidth(line)} columns`);
      if (ms >= CONFETTI_MS && (lines.length !== 1 || /[⠀-⣿]/.test(plain(lines[0])) || PIXEL_GLYPHS.some((glyph) => plain(lines[0]).includes(glyph)))) failures.push(`width ${width}, ${ms} ms: not one still row: ${JSON.stringify(lines.map(plain))}`);
    }
  }
  clock = landed + 3_600_000;
  const old = viewAt(landed).render(80);
  if (old.length !== 1 || !plain(old[0]).includes("confetti")) failures.push(`an entry from an hour ago: ${JSON.stringify(old.map(plain))}`);

  // The frame clock stops.
  const start = clock;
  const view = viewAt(start);
  view.render(80);
  if (clockFrames().size === 0) failures.push("the frame clock did not start");
  for (let ms = 0; ms <= CONFETTI_MS + 200; ms += 40) {
    clock = start + ms;
    tick();
    view.render(80);
  }
  clock = start + CONFETTI_MS + 400;
  tick();
  const before = redraws;
  for (let i = 0; i < 5; i++) {
    clock += 40;
    tick();
    view.render(80);
  }
  if (clockFrames().size !== 0 || redraws !== before) failures.push(`the frame clock still runs after it played: ${clockFrames().size} owners, ${redraws - before} redraws`);

  // Cost of one frame at 160 columns.
  const costs: number[] = [];
  const timed = viewAt(clock);
  const from = clock;
  for (let ms = 0; ms < CONFETTI_MS; ms += 10) {
    clock = from + ms;
    const begin = performance.now();
    timed.render(160);
    costs.push(performance.now() - begin);
  }
  const p95 = [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * 0.95) - 1];
  if (p95 >= 8) failures.push(`one frame at 160 columns: p95 ${p95.toFixed(2)} ms`);
  console.log(`frame p95 ${p95.toFixed(2)} ms at 160 columns`);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · confetti: seeded, on /confetti only, cannons and a radial burst with drag, 5+ shapes and a block layer; same frames with or without tui; widths 8-160, at most 6 rows, still after ${CONFETTI_MS} ms; the clock stops`);
process.exit(failures.length ? 1 : 0);
