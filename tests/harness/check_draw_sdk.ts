// The drawing kit for extension authors (chat-animation-tool-brief.md, Next e): `pi-tatui/draw`.
//   - it resolves by package name, and exports what the brief and the roadmap name;
//   - its confetti draws paper and specks inside a Stage of 8 to 160 columns, through confettiLayers
//     and through confettiPixels and confettiDots on pixelLayer and fxLayer alike, and is gone before
//     CONFETTI_MS;
//   - each of the 4 examples in examples/draw/ loads with a fake pi and draws inside its width,
//     8 to 160 columns, while it plays and at rest, and holds still at rest; under motion "reduced"
//     and "off" the orbit entry draws its last frame at once and asks for no frames;
//   - the corner-note example falls back to a notice without the screen fx patch; with it, its layer
//     fits every screen from 8 to 160 columns, stops asking for frames once it has slid in, shows its
//     ✕, and a click on the ✕ takes it away.
// Usage, from this folder: node --import ./register.mjs check_draw_sdk.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;

const failures: string[] = [];
const draw = (await import("pi-tatui/draw")) as Record<string, unknown>;
for (const name of [
  "chatAnimation",
  "validateSpec",
  "describeAnimation",
  "drawAnimation",
  "playMs",
  "animationView",
  "KINDS",
  "COLOR_TOKENS",
  "Stage",
  "clip",
  "sequence",
  "parallel",
  "stagger",
  "easeOut",
  "spring",
  "springTo",
  "confettiDots",
  "fxLayer",
  "confettiPixels",
  "pixelLayer",
  "confettiLayers",
  "tableSpark",
  "areaChart",
  "brailleSpark",
  "fullBar",
  "panelFrame",
  "splitGrid",
  "CONFETTI_MS",
  "runFrames",
  "stopFrames",
  "FRAME_MS",
  "currentMotion",
  "glyphsToLine",
  "tuiWidget",
  "registerToolRow",
  "screenLayer",
  "screenLayerAvailable",
  "anchorBox",
]) {
  if (draw[name] === undefined) failures.push(`pi-tatui/draw does not export ${name}`);
}

// The confetti, as an extension author would draw it with the kit alone.
{
  type Stage = { columns: number; rows: number; lines(mode: string): string[] };
  const StageClass = draw.Stage as new (columns: number, rows: number) => Stage;
  const layers = draw.confettiLayers as (stage: Stage, seed: number, t: number, theme: unknown) => void;
  const pixels = draw.confettiPixels as (seed: number, t: number, columns: number, rows: number) => unknown[];
  const dots = draw.confettiDots as (seed: number, t: number, columns: number, rows: number) => unknown[];
  const pixelLayer = draw.pixelLayer as (stage: Stage, pixels: unknown[], theme: unknown) => void;
  const fxLayer = draw.fxLayer as (stage: Stage, dots: unknown[], theme: unknown) => void;
  const end = draw.CONFETTI_MS as number;
  const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
  const drawn = (columns: number, rows: number, t: number, split: boolean) => {
    const stage = new StageClass(columns, rows);
    if (split) {
      pixelLayer(stage, pixels(3, t, columns, rows), theme);
      fxLayer(stage, dots(3, t, columns, rows), theme);
    } else layers(stage, 3, t, theme);
    return stage.lines(theme.getColorMode()).map(plain);
  };
  for (const split of [false, true]) {
    const how = split ? "pixelLayer and fxLayer" : "confettiLayers";
    for (let columns = 8; columns <= 160; columns++) {
      for (const t of [200, 800]) for (const line of drawn(columns, 6, t, split)) if (visibleWidth(line) > columns) failures.push(`${how} at ${t} ms, width ${columns}: ${visibleWidth(line)} columns`);
      if (drawn(columns, 6, end - 1, split).some((line) => line.trim())) failures.push(`${how} at ${end - 1} ms, width ${columns}: flakes left`);
    }
    const at = drawn(80, 12, 600, split).join("");
    if (!/[⠁-⣿]/.test(at) || !/[▘▝▀▖▌▞▛▗▚▐▜▄▙▟█]/.test(at)) failures.push(`${how} at 600 ms: no braille specks and quadrant paper both`);
  }
}

type View = { render(width: number): string[] };
type Command = { handler: (args: string, ctx: unknown) => unknown };
type Tool = { name: string; execute(id: string, params: object): Promise<{ details: unknown }>; renderResult(result: object, options: object, theme: unknown, context: object): View };
const fakePi = () => {
  const pi = {
    commands: new Map<string, Command>(),
    renderers: new Map<string, (entry: object, options: object, theme: unknown) => View>(),
    tools: new Map<string, Tool>(),
    appended: [] as { customType: string; data: unknown }[],
    on: () => {},
    registerCommand: (name: string, command: Command) => pi.commands.set(name, command),
    registerEntryRenderer: (type: string, renderer: (entry: object, options: object, theme: unknown) => View) => pi.renderers.set(type, renderer),
    registerTool: (tool: Tool) => pi.tools.set(tool.name, tool),
    appendEntry: (customType: string, data: unknown) => pi.appended.push({ customType, data }),
  };
  return pi;
};
const ctx = { hasUI: true, ui: { theme, notify: () => {}, setWidget: () => {} } };
/** Every row inside its width at 8-160 columns, at `times` ms after `landed`; the last time is at rest. */
const sweep = (name: string, view: () => View, landed: number, times: number[]) => {
  for (const at of times) {
    clock = landed + at;
    for (let width = 8; width <= 160; width++) {
      for (const line of view().render(width)) if (visibleWidth(line) > width) failures.push(`${name} at ${at} ms, width ${width}: ${visibleWidth(line)} columns`);
    }
  }
  clock = landed + times.at(-1)!;
  const rest = view().render(80).join("\n");
  clock += 60_000;
  if (view().render(80).join("\n") !== rest) failures.push(`${name} moves at rest`);
};
const load = async (file: string) => ((await import(`../../examples/draw/${file}`)) as { default: (pi: unknown) => void }).default;

// 1. A command that appends a celebrating card.
{
  const pi = fakePi();
  (await load("release-card.ts"))(pi);
  await pi.commands.get("release-card")?.handler("1.4.0", ctx);
  const entry = pi.appended[0];
  if (!entry) failures.push("release-card: /release-card appended nothing");
  else {
    const renderer = pi.renderers.get(entry.customType);
    if (renderer) failures.push("release-card: draws its own entry; chatAnimation's renderer should");
    const checked = (draw.validateSpec as (spec: unknown) => object)((entry.data as { spec?: unknown }).spec);
    if (!("spec" in checked)) failures.push(`release-card: appended a refused spec: ${JSON.stringify(checked)}`);
  }
}

// 2. A tool whose result row is an animation.
{
  const pi = fakePi();
  (await load("build-status-tool.ts"))(pi);
  const tool = pi.tools.get("build_status");
  if (!tool) failures.push("build-status-tool: no build_status tool");
  else {
    const result = await tool.execute("c1", {});
    const context = { state: {}, invalidate: () => {} };
    const landed = clock;
    sweep("build-status-tool", () => tool.renderResult(result, { expanded: false, isPartial: false }, theme, context), landed, [0, 400, 5_000]);
  }
}

// 3. An entry drawn with its own Stage and timeline.
{
  const pi = fakePi();
  (await load("orbit-entry.ts"))(pi);
  await pi.commands.get("orbit")?.handler("", ctx);
  const entry = pi.appended[0];
  const renderer = entry && pi.renderers.get(entry.customType);
  if (!renderer) failures.push("orbit-entry: /orbit appended no entry it draws");
  else {
    const landed = clock;
    const stored = { customType: entry.customType, data: entry.data, id: "o1", timestamp: new Date(landed).toISOString() };
    const view = renderer(stored, { expanded: false }, theme);
    const frames = new Set<string>();
    for (let ms = 0; ms < 1_500; ms += 100) {
      clock = landed + ms;
      frames.add(view.render(60).join("\n"));
    }
    if (frames.size < 4) failures.push(`orbit-entry barely moved: ${frames.size} frames`);
    sweep("orbit-entry", () => view, landed, [0, 700, 5_000]);
    const rest = view.render(60).join("\n");
    const { drawFrames, setMotion } = await import("../../compact-tool-rows/frame-clock.ts");
    const owners = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
    drawFrames(owners, clock);
    for (const motion of ["reduced", "off"] as const) {
      setMotion(motion);
      clock = landed;
      const first = renderer(stored, { expanded: false }, theme).render(60);
      if (first.join("\n") !== rest) failures.push(`orbit-entry under motion ${motion} first draws ${JSON.stringify(first.map((line) => line.replace(/\x1b\[[0-9;:]*m/g, "")))}`);
      if (owners.size) failures.push(`orbit-entry under motion ${motion} asks for frames`);
    }
    setMotion("full");
  }
}

// 4. A command that appends a session dashboard.
{
  const pi = fakePi();
  (await load("session-dashboard.ts"))(pi);
  await pi.commands.get("session-dashboard")?.handler("", ctx);
  const entry = pi.appended[0];
  const spec = (entry?.data as { spec?: { kind?: string } } | undefined)?.spec;
  const checked = (draw.validateSpec as (spec: unknown) => object)(spec);
  if (spec?.kind !== "dashboard" || !("spec" in checked)) failures.push(`session-dashboard: appended ${JSON.stringify(checked)}`);
  else {
    const drawAt = draw.drawAnimation as (spec: unknown, t: number, width: number, theme: unknown) => string[];
    const drawn = drawAt(spec, 60_000, 120, theme);
    if (drawn.length !== 16) failures.push(`session-dashboard: ${drawn.length} rows at 120 columns, want 16`);
    const play = (draw.playMs as (spec: unknown) => number)(spec);
    const landed = clock;
    sweep("session-dashboard", () => ({ render: (width: number) => drawAt(spec, clock - landed, width, theme) }), landed, [0, play / 2, play]);
  }
}

// 6. A note over the screen's corner, on a screen layer.
{
  const { TuiAltScreen } = await import("@earendil-works/pi-tui");
  const { installScreenFx } = await import("../../compact-tool-rows/chat-animation/screen-fx.ts");
  const { attachScreenLayers, layerRegistry } = await import("../../compact-tool-rows/chat-animation/screen-layer.ts");
  const { drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
  const frames = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
  const notes: string[] = [];
  const noteCtx = { hasUI: true, ui: { theme, notify: (text: string) => notes.push(text), setWidget: () => {} } };
  const pi = fakePi();
  (await load("corner-note.ts"))(pi);
  await pi.commands.get("corner-note")?.handler("Build passed", noteCtx);
  if (notes[0] !== "Build passed" || layerRegistry().layers.size) failures.push(`corner-note without the patch: notices ${JSON.stringify(notes)}, ${layerRegistry().layers.size} layers`);
  const fx = installScreenFx();
  attachScreenLayers({ requestRender: () => {}, theme });
  const base = Object.getPrototypeOf(TuiAltScreen.prototype) as { applyLineResets(this: object, lines: string[]): string[] };
  const screen = (columns: number, rows: number) => base.applyLineResets.call(Object.assign(Object.create(base), { terminal: { columns, rows } }), Array.from({ length: rows }, () => ""));
  const landed = clock;
  await pi.commands.get("corner-note")?.handler("Build passed 日本語", noteCtx);
  for (const at of [0, 120, 240]) {
    clock = landed + at;
    for (let width = 8; width <= 160; width++) {
      for (const line of screen(width, 6)) if (visibleWidth(line) > width) failures.push(`corner-note at ${at} ms, width ${width}: ${visibleWidth(line)} columns`);
    }
  }
  clock = landed + 280;
  drawFrames(frames, clock);
  if (frames.size) failures.push(`corner-note still asks for frames after it slid in: ${frames.size} owners`);
  const shown = screen(80, 6).map((line) => line.replace(/\x1b\[[0-9;:]*m/g, ""));
  if (!shown[2]?.includes("Build passed 日本語 ✕")) failures.push(`corner-note at rest: ${JSON.stringify(shown.slice(0, 4))}`);
  const [entry] = layerRegistry().layers;
  entry?.spec.onClick?.({ x: (entry.drawn?.box.columns ?? 0) - 2, y: 1, button: 0 });
  if (layerRegistry().layers.size) failures.push("corner-note: a click on its ✕ left it on screen");
  attachScreenLayers(undefined);
  fx?.restore();
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · pi-tatui/draw resolves and exports the kit; its confetti fits 8-160 and is gone in time; its 4 examples draw inside widths 8-160 and hold still at rest; the corner note fits 8-160, holds still and closes on ✕`);
process.exit(failures.length ? 1 : 0);
