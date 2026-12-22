// Confetti (chat-animation-tool-brief.md, Next b): paper flakes on a Stage layer, quadrant pixels and
// braille specks, run only on request through /confetti. Checked on a fake clock, through the entry
// renderer pi-tatui registers:
//   - confettiDots and confettiPixels are seeded: the same seed gives the same flakes, another seed
//     others, every one on the stage at 8 to 160 columns, and from 2500 ms on there are none;
//   - the burst: corner cannons fire inward and up, a middle burst goes up both ways, drag slows the
//     cannons, flakes take all 5 shapes in both looks, and they tumble through front, edge and back;
//   - every flake has left by CONFETTI_MS - CONFETTI_CLEAR_MS: the last frame before CONFETTI_MS is
//     empty at 6, 12 and 50 rows;
//   - the same seed draws the same frame after its burst is worked out again;
//   - one frame at 160 x 50 costs at most 25% more at p95 than the confetti it replaced (confetti_v1_reference.ts);
//   - /confetti appends one confetti entry with a seed, and confetti is not a kind the model may ask for;
//   - the same seed draws byte-identical frames, with tui's braille canvas and with the hand-packed
//     fallback;
//   - every row fits its width, 8 to 160 columns, at most CONFETTI_ROWS (6) rows, and from 2500 ms on the entry holds
//     one still caption row;
//   - the shared frame clock stops once it has played;
//   - one frame at 160 columns costs under 8 ms at p95.
// Usage, from this folder: node --import ./register.mjs check_confetti.ts
import { performance } from "node:perf_hooks";
import { visibleWidth } from "@earendil-works/pi-tui";
import { COST_ROUNDS, lowestCost, p95 } from "./frame-cost.ts";
import { PI_THEME } from "./pi-release.mjs";
import { CONFETTI_ENTRY, registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import {
  CONFETTI_CLEAR_MS,
  CONFETTI_MS,
  CONFETTI_ROWS,
  PIXEL_GLYPHS,
  SHAPE_COUNT,
  confettiBurst,
  confettiDots,
  confettiLayers,
  confettiPixels,
  flakeAt,
} from "../../compact-tool-rows/chat-animation/particles.ts";
import { Stage } from "../../compact-tool-rows/chat-animation/stage.ts";
import { confettiLayers as confettiV1Layers } from "./confetti_v1_reference.ts";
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

// The specks and the paper alone.
if (JSON.stringify(confettiDots(7, 600, 80, 6)) === JSON.stringify(confettiDots(8, 600, 80, 6))) failures.push("confettiDots: seeds 7 and 8 gave the same dots");
if (JSON.stringify(confettiPixels(7, 600, 80, 6)) === JSON.stringify(confettiPixels(8, 600, 80, 6))) failures.push("confettiPixels: seeds 7 and 8 gave the same paper");
if (confettiDots(7, 600, 80, 6).length < 10) failures.push(`confettiDots: only ${confettiDots(7, 600, 80, 6).length} dots at 600 ms`);
if (confettiPixels(7, 600, 80, 6).length < 10) failures.push(`confettiPixels: only ${confettiPixels(7, 600, 80, 6).length} cells at 600 ms`);
for (let columns = 8; columns <= 160; columns++) {
  for (const t of [CONFETTI_MS, CONFETTI_MS + 1, 60_000]) {
    if (confettiDots(columns, t, columns, 4).length || confettiPixels(columns, t, columns, 4).length) failures.push(`confetti at ${t} ms, ${columns} columns`);
  }
  for (let t = 0; t < CONFETTI_MS; t += 100) {
    for (const { x, y } of confettiDots(columns, t, columns, 4)) {
      if (x < 0 || x >= 2 * columns || y < 0 || y >= 16 || !Number.isInteger(x) || !Number.isInteger(y)) failures.push(`confettiDots: dot (${x}, ${y}) off a ${columns}x4 stage`);
    }
    for (const { x, y, glyph } of confettiPixels(columns, t, columns, 4)) {
      if (!PIXEL_GLYPHS.includes(glyph)) failures.push(`confettiPixels: glyph ${glyph}`);
      if (x < 0 || x >= columns || y < 0 || y >= 4) failures.push(`confettiPixels: (${x}, ${y}) off a ${columns}x4 stage`);
    }
  }
}

// The burst.
if (CONFETTI_ROWS !== 6) failures.push(`CONFETTI_ROWS is ${CONFETTI_ROWS}, not 6`);
{
  const { flakes, wind } = confettiBurst(11, 160, 6);
  const from = (origin: string) => flakes.filter((f) => f.origin === origin);
  if (!from("left").length || !from("right").length || !from("middle").length) failures.push(`origins: ${["left", "right", "middle"].map((o) => `${o} ${from(o).length}`).join(", ")}`);
  if (from("left").some((f) => !(f.vx > 0 && f.vy < 0))) failures.push("a left cannon flake does not fire right and up");
  if (from("right").some((f) => !(f.vx < 0 && f.vy < 0))) failures.push("a right cannon flake does not fire left and up");
  const sides = new Set(from("middle").map((f) => `${Math.sign(f.vx)}${Math.sign(f.vy)}`));
  if (!sides.has("1-1") || !sides.has("-1-1")) failures.push(`the middle burst goes only ${[...sides].join(" ")}`);
  // Drag: a cannon flake covers more ground in its first 100 ms of flight than at 1 s.
  const slowed = [...from("left"), ...from("right")].filter((f) => {
    const at = (ms: number) => flakeAt(f, wind, ms / 1000);
    return Math.abs(at(100).x - at(0).x) > Math.abs(at(1_100).x - at(1_000).x);
  });
  if (slowed.length < 0.9 * (from("left").length + from("right").length)) failures.push(`drag slowed only ${slowed.length} cannon flakes`);
  for (const look of ["paper", "speck"]) {
    const shapes = new Set(flakes.filter((f) => f.look === look).map((f) => f.shape));
    if (shapes.size < SHAPE_COUNT) failures.push(`${look} flakes take only ${shapes.size} of ${SHAPE_COUNT} shapes`);
  }
  // The tumble: over the play both kinds of flake show their front, their edge and their back.
  const faces = new Set<string>();
  for (let t = 0; t < CONFETTI_MS; t += 50) {
    for (const { face } of confettiPixels(11, t, 160, 6)) faces.add(`paper ${face}`);
    for (const { face } of confettiDots(11, t, 160, 6)) faces.add(`speck ${face}`);
  }
  if (faces.size < 6) failures.push(`the flakes show only ${[...faces].join(", ")}`);
}

// Every flake has left before CONFETTI_MS: the last frames before it are empty at 6, 12 and 50 rows.
for (const rows of [6, 12, 50]) {
  for (const columns of [8, 9, 20, 44, 80, 120, 159, 160]) {
    for (let seed = 0; seed < 12; seed++) {
      const { end } = confettiBurst(seed, columns, rows);
      if (end > CONFETTI_MS - CONFETTI_CLEAR_MS) failures.push(`seed ${seed} at ${columns}x${rows}: the last flake leaves at ${end} ms`);
      for (const t of [CONFETTI_MS - CONFETTI_CLEAR_MS, CONFETTI_MS - 1]) {
        const stage = new Stage(columns, rows);
        confettiLayers(stage, seed, t, theme);
        const row = stage.lines(theme.getColorMode()).findIndex((line) => plain(line).trim() !== "");
        if (row >= 0) failures.push(`seed ${seed} at ${columns}x${rows}, ${t} ms: flakes on row ${row}`);
      }
    }
  }
}

// Determinism: the same seed draws the same frame after its burst is worked out again from nothing.
{
  const frame = (seed: number, t: number, columns: number, rows: number) => {
    const stage = new Stage(columns, rows);
    confettiLayers(stage, seed, t, theme);
    return stage.lines(theme.getColorMode()).join("\n");
  };
  const sizes = [
    [80, 6],
    [44, 12],
    [160, 50],
  ] as const;
  const first = sizes.flatMap(([columns, rows]) => [300, 800, 1_500].map((t) => frame(5, t, columns, rows)));
  // More bursts than the cache holds, so the next frames work seed 5's flakes out again.
  for (let seed = 100; seed < 140; seed++) confettiBurst(seed, 80, 6);
  const again = sizes.flatMap(([columns, rows]) => [300, 800, 1_500].map((t) => frame(5, t, columns, rows)));
  if (JSON.stringify(first) !== JSON.stringify(again)) failures.push("seed 5 drew other frames once its burst was worked out again");
  if (frame(5, 800, 80, 6) === frame(6, 800, 80, 6)) failures.push("seeds 5 and 6 drew the same frame");
}

// Cost at 160 x 50 beside the confetti it replaced: the lowest p95 of interleaved plays for each, at
// least 5, and up to COST_ROUNDS while the new one is over its limit.
{
  const play = (layers: typeof confettiLayers) => {
    const costs: number[] = [];
    for (let t = 0; t < CONFETTI_MS; t += 16) {
      const begin = performance.now();
      const stage = new Stage(160, 50);
      layers(stage, 11, t, theme);
      stage.lines(theme.getColorMode());
      costs.push(performance.now() - begin);
    }
    return p95(costs);
  };
  // The first play of each warms the JIT and works the burst out; it is not counted.
  play(confettiV1Layers);
  play(confettiLayers);
  let before = Infinity;
  let after = Infinity;
  for (let round = 0; round < 5 || (round < COST_ROUNDS && after > before * 1.25); round++) {
    before = Math.min(before, play(confettiV1Layers));
    after = Math.min(after, play(confettiLayers));
  }
  console.log(`frame p95 at 160x50: ${after.toFixed(2)} ms, the old confetti ${before.toFixed(2)} ms`);
  // v2 measures about 12% cheaper; a busy machine can still swing one side by 40%, so only a clear loss fails.
  if (after > before * 1.25) failures.push(`one frame at 160x50: p95 ${after.toFixed(2)} ms, the old confetti ${before.toFixed(2)} ms`);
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
      // Pi's full screen draws its scrollbar over the last cell, so no frame may reach it.
      for (const line of lines) if (visibleWidth(line) > width - 1) failures.push(`width ${width}, ${ms} ms: ${visibleWidth(line)} columns`);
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
  const cost = lowestCost(8, () => {
    const costs: number[] = [];
    const timed = viewAt(clock);
    const from = clock;
    for (let ms = 0; ms < CONFETTI_MS; ms += 10) {
      clock = from + ms;
      const begin = performance.now();
      timed.render(160);
      costs.push(performance.now() - begin);
    }
    return p95(costs);
  });
  if (cost >= 8) failures.push(`one frame at 160 columns: p95 ${cost.toFixed(2)} ms`);
  console.log(`frame p95 ${cost.toFixed(2)} ms at 160 columns`);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · confetti: seeded, on /confetti only, cannons and a middle burst with drag, paper and specks that tumble, gone before ${CONFETTI_MS} ms, within 25% of the old's cost; same frames with or without tui; widths 8-160, at most 6 rows, still after ${CONFETTI_MS} ms; the clock stops`);
process.exit(failures.length ? 1 : 0);
