// Screen layers (screen-layer.ts, pi-tatui/draw's screenLayer): cells over pi's whole screen, drawn by
// the "screen fx" patch on pi-tui's applyLineResets, clicks routed by its wrapper on TuiAltScreen.
//   - two layers at once draw in z-order, and a layer made later draws over one with the same z;
//   - an onStop given through update() is the one a stop calls;
//   - in a session without a screen (pi's RPC, JSON and print modes) no layer is available, a
//     toast returns false, and a layer made before pi-tatui's session_start stops; on pi's screen that
//     same early layer stays;
//   - every cell no layer covers keeps its text and its style, byte for byte, on a sample screen with
//     colours, bold, a link and wide glyphs (but the other half of a wide glyph a layer half covers,
//     which turns into a space by design); rows with no layer cell are pi's own, byte for byte;
//   - every anchor lands where screen-layer.ts says, and its draw gets a stage the size of that box, at
//     widths 8-160 and heights 6-50; only "screen" and "scrollbar" reach the last column;
//   - pi's overlays stay readable: a layer's cells under an overlay go, unless it asks for overOverlays;
//   - a still layer adds 0 frame owners; a moving one runs the shared clock until movesUntil, then
//     stops it; under motion "reduced" a moving layer adds 0 frame owners and draws at movesUntil;
//   - remove() leaves 0 layers, 0 frame owners and pi's own screen;
//   - on pi's real TuiAltScreen, a click on a clickable layer's cell reaches the layer, at the column
//     and row inside its box, and pi sees neither press nor release; a click outside its cells, a
//     click on a layer without onClick and a wheel turn reach pi;
//   - a layer whose redrawKey throws draws nothing, a view whose hints throw has no tags, and the rest go on;
//   - a throw in the patch mid-frame stops every layer, each owner hears it once, and pi's result
//     comes back; with the patch unavailable (PI_TATUI_SAFE=1) a new layer is inactive, says why,
//     and changes nothing.
// Usage, from this folder: node --import ./register.mjs check_screen_layer.ts
import { registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import { toast } from "../../compact-tool-rows/toasts.ts";
import { stopScreenLayers } from "../../compact-tool-rows/chat-animation/screen-layer.ts";
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { installScreenFx } from "../../compact-tool-rows/chat-animation/screen-fx.ts";
import { type ScreenAnchor, type ScreenLayerSpec, attachScreenLayers, layerRegistry, screenLayer, screenLayerAvailable } from "../../compact-tool-rows/chat-animation/screen-layer.ts";
import { attachWordMap, tagWords, wordTargets } from "../../compact-tool-rows/word-tags.ts";
import { reportPatchesTo } from "../../compact-tool-rows/pi-patches.ts";
import { drawFrames, setMotion } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(clockFrames(), Date.now());
const failures: string[] = [];
const fail = (why: string) => failures.push(why);
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");

const base = Object.getPrototypeOf(TuiAltScreen.prototype) as { applyLineResets(this: object, lines: string[]): string[] };
const original = base.applyLineResets;
const notices: string[] = [];
reportPatchesTo((message) => notices.push(message));
const fx = installScreenFx();
if (!fx || !screenLayerAvailable() || !screenLayerAvailable({ clicks: true })) {
  console.log("FAIL the screen fx patch did not install");
  process.exit(1);
}
let renders = 0;
attachScreenLayers({ requestRender: () => renders++, theme });

type Overlay = { bounds?: { row: number; col: number; width: number; height: number } };
const screen = (columns: number, rows: number, overlays: Overlay[] = []) => Object.assign(Object.create(base), { terminal: { columns, rows }, overlayStack: overlays });
const stamp = (columns: number, rows: number, lines: string[], overlays: Overlay[] = []) => base.applyLineResets.call(screen(columns, rows, overlays), [...lines]);
const own = (lines: string[]) => original.call(Object.create(base), [...lines]);
const fill = (char: string, ink = {}) => (stage: { columns: number; rows: number; layer(): { put(x: number, y: number, text: string, ink?: object): number } }) => {
  const layer = stage.layer();
  for (let y = 0; y < stage.rows; y++) layer.put(0, y, char.repeat(stage.columns), ink);
};
const layers = () => layerRegistry().layers.size;

/** Each column of a line: the grapheme there ("" for a wide glyph's second half) and the styles and link open on it. */
function cells(line: string): { text: string; style: string }[] {
  const out: { text: string; style: string }[] = [];
  let styles: string[] = [];
  let link = "";
  const escape = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S])/y;
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\x1b") {
      escape.lastIndex = i;
      const code = escape.exec(line)?.[0] ?? line[i];
      i += code.length;
      if (/^\x1b\[[0-9;:]*m$/.test(code)) styles = code === "\x1b[0m" || code === "\x1b[m" ? [] : [...styles, code];
      else if (code.startsWith("\x1b]8;")) link = /^\x1b\]8;[^;]*;([^\x07\x1b]*)/.exec(code)?.[1] ?? "";
      continue;
    }
    const stop = line.indexOf("\x1b", i);
    const text = line.slice(i, stop < 0 ? line.length : stop);
    i += text.length;
    for (const { segment } of graphemes.segment(text)) {
      const width = visibleWidth(segment);
      const style = styles.join("") + link;
      if (width === 0) {
        if (out.length) out[out.length - 1].text += segment;
        continue;
      }
      out.push({ text: segment, style });
      if (width === 2) out.push({ text: "", style });
    }
  }
  return out;
}

// Two layers at once, in z-order, over a styled sample screen.
{
  const W = 60;
  const H = 12;
  const sample = Array.from({ length: H }, (_, y) =>
    y % 3 === 0
      ? `\x1b[1m\x1b[38;5;${y + 1}mbold ${y}\x1b[22m plain 日本語 \x1b]8;;https://example.com/${y}\x07link\x1b]8;;\x07 \x1b[48;5;236mshaded 🎉 tail\x1b[0m`
      : `\x1b[3${y % 7}mrow ${y}: some words in a colour, and 漢字 too\x1b[0m`,
  );
  const want = own(sample);
  const low = screenLayer({ anchor: { at: "top-left", columns: 20, rows: 4, inset: { x: 2, y: 1 } }, draw: fill("L", { fg: theme.colors.accent }) });
  const high = screenLayer({ anchor: { at: "top-left", columns: 6, rows: 2, inset: { x: 10, y: 2 } }, z: 1, draw: fill("H", { fg: theme.colors.warning }) });
  const later = screenLayer({ anchor: { at: "top-left", columns: 3, rows: 1, inset: { x: 4, y: 1 } }, draw: fill("S") });
  const got = stamp(W, H, sample);
  const covered = (x: number, y: number) => (y >= 1 && y < 5 && x >= 2 && x < 22) || (y >= 2 && y < 4 && x >= 10 && x < 16);
  for (let y = 0; y < H; y++) {
    if (![1, 2, 3, 4].includes(y) && got[y] !== want[y]) fail(`row ${y} has no layer cell but is not pi's own: ${JSON.stringify(got[y])}`);
    const before = cells(want[y]);
    const after = cells(got[y]);
    for (let x = 0; x < W; x++) {
      const expected = y >= 2 && y < 4 && x >= 10 && x < 16 ? "H" : y === 1 && x >= 4 && x < 7 ? "S" : covered(x, y) ? "L" : undefined;
      if (expected) {
        if (after[x]?.text !== expected) fail(`row ${y}, column ${x}: ${JSON.stringify(after[x]?.text)}, want the layer's ${expected}`);
        continue;
      }
      // The other half of a wide glyph a layer half covers turns into a space (check_stage_compositor.ts).
      const halfCovered = (before[x]?.text === "" && covered(x - 1, y)) || (before[x + 1]?.text === "" && covered(x + 1, y));
      if (halfCovered) continue;
      const a = before[x] ?? { text: " ", style: "" };
      const b = after[x] ?? { text: " ", style: "" };
      if (a.text !== b.text || (a.text.trim() && a.style !== b.style)) fail(`row ${y}, column ${x}: ${JSON.stringify(b)} where pi had ${JSON.stringify(a)}`);
    }
  }
  // Raise the low layer above the high one: its cells win where they meet.
  low.update({ z: 2 });
  const raised = cells(stamp(W, H, sample)[2]);
  if (raised[10]?.text !== "L") fail(`after update({ z: 2 }) the low layer is not on top: ${JSON.stringify(raised[10])}`);
  for (const handle of [low, high, later]) handle.remove();
  if (layers() !== 0) fail(`${layers()} layers after remove()`);
  if (JSON.stringify(stamp(W, H, sample)) !== JSON.stringify(want)) fail("after remove() the screen is not pi's own");
}

// Anchors at widths 8-160 and heights 6-50: where each lands, and the stage its draw gets.
{
  const anchors: { anchor: ScreenAnchor; want: (W: number, H: number) => [x0: number, x1: number, y0: number, y1: number] }[] = [
    { anchor: { at: "screen" }, want: (W, H) => [0, W, 0, H] },
    { anchor: { at: "top-left", columns: 12, rows: 3 }, want: (W, H) => [0, Math.min(12, W - 1), 0, Math.min(3, H)] },
    { anchor: { at: "top-right", columns: 30, rows: 4, inset: { x: 1, y: 1 } }, want: (W, H) => [Math.max(0, W - 1 - 30 - 1), W - 2, 1, Math.min(5, H)] },
    { anchor: { at: "bottom-left", columns: 20, rows: 2, inset: { y: 1 } }, want: (W, H) => [0, Math.min(20, W - 1), H - 3, H - 1] },
    { anchor: { at: "bottom-right", columns: 200, rows: 100 }, want: (W, H) => [0, W - 1, 0, H] },
    { anchor: { at: "row", row: 2, columns: 10, rows: 2 }, want: (W) => [Math.max(0, W - 1 - 10), W - 1, 2, 4] },
    { anchor: { at: "row", row: -1, columns: 5, side: "left" }, want: (_W, H) => [0, 5, H - 1, H] },
    { anchor: { at: "scrollbar", top: 1 }, want: (W, H) => [W - 1, W, 1, H] },
    { anchor: { at: "scrollbar", top: 2, rows: 3 }, want: (W) => [W - 1, W, 2, 5] },
  ];
  let checked = 0;
  for (const { anchor, want } of anchors) {
    let size = { columns: 0, rows: 0 };
    const handle = screenLayer({ anchor, draw: (stage) => ((size = { columns: stage.columns, rows: stage.rows }), fill("#")(stage)) });
    for (let W = 8; W <= 160; W++) {
      for (const H of [6, 7, 9, 13, 24, 37, 50]) {
        const [x0, x1, y0, y1] = want(W, H);
        // A still layer draws again only when its box changes: `size` is from the draw that made the cells shown.
        const rows = stamp(W, H, Array.from({ length: H }, () => "")).map(plain);
        checked++;
        if (size.columns !== x1 - x0 || size.rows !== y1 - y0) {
          fail(`${JSON.stringify(anchor)} at ${W} x ${H}: draw got ${size.columns} x ${size.rows}, want ${x1 - x0} x ${y1 - y0}`);
          continue;
        }
        rows.forEach((row, y) => {
          const cols = [...row].flatMap((char, x) => (char === "#" ? [x] : []));
          const wantCols = y >= y0 && y < y1 ? Array.from({ length: x1 - x0 }, (_, i) => x0 + i) : [];
          if (cols.join() !== wantCols.join()) fail(`${JSON.stringify(anchor)} at ${W} x ${H}, row ${y}: columns ${cols[0]}-${cols.at(-1)}, want ${wantCols[0]}-${wantCols.at(-1)}`);
          if (visibleWidth(row) > W) fail(`${JSON.stringify(anchor)} at ${W} x ${H}, row ${y}: ${visibleWidth(row)} columns`);
        });
      }
    }
    handle.remove();
  }
  if (!checked) fail("no anchor case ran");
}

// pi's overlays stay readable.
{
  const overlay = [{ bounds: { row: 1, col: 3, width: 4, height: 2 } }, { bounds: undefined }];
  const under = screenLayer({ anchor: { at: "screen" }, draw: fill("u") });
  let rows = stamp(20, 6, Array.from({ length: 6 }, () => ""), overlay).map(plain);
  if (rows[1].slice(3, 7).includes("u") || rows[2].slice(3, 7).includes("u") || !rows[1].startsWith("uuu") || rows[1][7] !== "u") fail(`a layer drew under an overlay: ${JSON.stringify(rows.slice(0, 3))}`);
  under.update({ overOverlays: true });
  rows = stamp(20, 6, Array.from({ length: 6 }, () => ""), overlay).map(plain);
  if (rows[1].slice(3, 7) !== "uuuu") fail(`overOverlays did not draw over the overlay: ${JSON.stringify(rows[1])}`);
  under.remove();
}

// The frame clock: still layers add no owner, moving ones run until movesUntil, reduced motion draws the still frame.
{
  const still = screenLayer({ anchor: { at: "top-left", columns: 4, rows: 1 }, draw: fill("s") });
  if (clockFrames().size !== 0) fail(`a still layer added ${clockFrames().size} frame owners`);
  let drawnAt: number[] = [];
  const start = clock;
  const spec: ScreenLayerSpec = { anchor: { at: "top-right", columns: 4, rows: 1 }, movesUntil: start + 200, draw: (stage, now) => (drawnAt.push(now), fill("m")(stage)) };
  const moving = screenLayer(spec);
  const another = screenLayer({ ...spec, anchor: { at: "bottom-left", columns: 3, rows: 1 } });
  if (clockFrames().size !== 1) fail(`two moving layers hold ${clockFrames().size} frame owners, want 1`);
  const before = renders;
  for (let ms = 40; ms <= 280; ms += 40) {
    clock = start + ms;
    tick();
  }
  if (clockFrames().size !== 0) fail(`the frame clock still runs past movesUntil: ${clockFrames().size} owners`);
  if (renders - before !== 5) fail(`${renders - before} renders asked for while moving 200 ms on a 40 ms clock, want 5 (4 frames and one after)`);
  const extra = renders;
  clock = start + 400;
  tick();
  if (renders !== extra) fail("renders asked for after the layers stopped moving");
  moving.remove();
  another.remove();
  still.remove();
  if (clockFrames().size !== 0 || layers() !== 0) fail(`after remove(): ${clockFrames().size} frame owners, ${layers()} layers`);

  setMotion("reduced");
  drawnAt = [];
  const reduced = screenLayer({ ...spec, movesUntil: clock + 500 });
  if (clockFrames().size !== 0) fail(`under motion "reduced" a moving layer added ${clockFrames().size} frame owners`);
  stamp(20, 6, Array.from({ length: 6 }, () => ""));
  if (drawnAt.at(-1) !== clock + 500) fail(`under motion "reduced" a moving layer drew at ${drawnAt.at(-1)! - clock} ms, want its still frame at movesUntil (500)`);
  reduced.remove();
  setMotion("full");
}

// update({ onStop }) replaces the handler a stop calls.
{
  const stops: string[] = [];
  const layer = screenLayer({ anchor: { at: "screen" }, draw: fill("o"), onStop: () => stops.push("made with") });
  layer.update({ onStop: () => stops.push("updated") });
  stopScreenLayers("the session ended");
  if (stops.join() !== "updated") fail(`after update({ onStop }) a stop called ${JSON.stringify(stops)}, want ["updated"]`);
}

// Clicks on pi's real full screen.
{
  const terminal: any = {
    start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 30, kittyProtocolActive: false,
    moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
    setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
  };
  class Screen extends TuiAltScreen {
    draw(): void {
      this.doRender();
    }
  }
  /** A transcript row that records the mouse events pi routes to it. */
  const piGot: string[] = [];
  class Probe extends Text {
    handleMouse(event: { type: string }) {
      piGot.push(event.type);
      return { handled: true };
    }
  }
  const interactive = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive`;
  const { createChatViewport } = await import(`${interactive}/chat-viewport.js`);
  const document = new Container();
  for (let i = 0; i < 60; i++) document.addChild(new Probe(`probe row ${i}`, 1, 0));
  const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
  const viewport = createChatViewport({ document, ...dock, scrollbar: "auto" });
  const full = new Screen(terminal, false);
  for (const component of [document, ...Object.values(dock)]) full.addChild(component);
  full.setLayoutRoot(viewport.root);
  full.start();
  const clicks: { x: number; y: number; button: number }[] = [];
  const button = screenLayer({ anchor: { at: "top-right", columns: 8, rows: 3, inset: { y: 2 } }, onClick: (click) => clicks.push(click), draw: (stage) => stage.layer().put(2, 1, "[ x ]") });
  const deaf = screenLayer({ anchor: { at: "top-left", columns: 6, rows: 1, inset: { y: 4 } }, draw: fill("d") });
  full.draw();
  // pi's whole input path, from the top: private to pi-tui's TuiBase, so read by name.
  const handleTerminalInput: (this: Screen, data: string) => void = Reflect.get(full, "handleTerminalInput");
  const input = (data: string) => handleTerminalInput.call(full, data);
  const click = (x: number, y: number, code = 0) => {
    input(`\x1b[<${code};${x + 1};${y + 1}M`);
    input(`\x1b[<${code};${x + 1};${y + 1}m`);
  };
  const shown = full.getScreenLines().map(plain);
  // The box: columns 71-78 (80 - 1 - 8 to the scrollbar column), rows 2-4; "[ x ]" at its column 2-6, row 1.
  if (shown[3]?.slice(73, 78) !== "[ x ]") fail(`the clickable layer is not on pi's screen: ${JSON.stringify(shown[3])}`);
  click(75, 3);
  if (clicks.length !== 1 || clicks[0].x !== 4 || clicks[0].y !== 1 || clicks[0].button !== 0) fail(`a click on the layer's cell reached it as ${JSON.stringify(clicks)}, want { x: 4, y: 1, button: 0 }`);
  if (piGot.length) fail(`pi saw a click on the layer's cell: ${JSON.stringify(piGot)}`);
  click(77, 3, 2);
  if (clicks.at(-1)?.button !== 2) fail(`a right click reached the layer as ${JSON.stringify(clicks.at(-1))}`);
  const onLayer = clicks.length;
  // Inside the box but on an empty cell, on a layer without onClick, and on plain transcript.
  for (const [x, y] of [[72, 3], [2, 4], [20, 10]]) {
    const had = piGot.length;
    click(x, y);
    if (piGot.length === had) fail(`a click at ${x}, ${y} (not on a clickable cell) did not reach pi`);
  }
  input("\x1b[<64;76;4M");
  if (clicks.length !== onLayer) fail("a wheel turn over the layer reached it");
  button.remove();
  deaf.remove();
  full.draw();
  const had = piGot.length;
  click(75, 3);
  if (clicks.length !== onLayer || piGot.length === had) fail("after remove() a click where the layer was did not reach pi");
  full.stop();
}

// An owner's code that throws costs that owner its layer or its tags, and nobody else's.
{
  const faulty = screenLayer({ anchor: { at: "top-left", columns: 2, rows: 1 }, redrawKey: () => { throw new Error("no key"); }, draw: fill("F") });
  const sound = screenLayer({ anchor: { at: "top-left", columns: 2, rows: 1, inset: { x: 4, y: 0 } }, draw: fill("S") });
  const row = plain(stamp(20, 2, ["one two three", ""])[0]);
  if (row.slice(4, 6) !== "SS" || row.includes("F")) fail(`with a layer whose redrawKey throws, the row is ${JSON.stringify(row)}`);
  if (!faulty.active || !sound.active) fail(`a redrawKey that throws stopped a layer: ${faulty.active}/${sound.active}`);
  faulty.remove();
  sound.remove();
  const view = (text: string) => ({ render: () => [text], invalidate() {} });
  const [bad, good] = [view("bad word"), view("good word")];
  tagWords(bad, "bad", () => { throw new Error("no hints"); });
  tagWords(good, "good", () => [{ kind: "word", text: "good" }] as never);
  const boxOf = (component: { render(width: number): string[] }, y: number) => ({ component, rect: { x: 0, y, width: 20, height: 1 }, clip: { x: 0, y, width: 20, height: 1 }, children: [], lines: component.render(20) });
  attachWordMap({ mode: "fullscreen", terminal: { columns: 20, rows: 2 }, currentLayout: { root: { rect: { x: 0, y: 0, width: 20, height: 2 }, children: [boxOf(bad, 0), boxOf(good, 1)] } } } as never);
  let tags: string[] | string;
  try {
    tags = wordTargets().map((tag) => tag.text);
  } catch (error) {
    tags = (error as Error).message;
  }
  if (JSON.stringify(tags) !== '["good"]') fail(`with a view whose hints throw, the word map gives ${JSON.stringify(tags)}`);
  attachWordMap(undefined);
}

// A throw mid-frame stops every layer once; then no layer can be made.
{
  const stops: string[] = [];
  const a = screenLayer({ anchor: { at: "screen" }, draw: fill("a"), onStop: (why) => stops.push(`a: ${why}`) });
  const b = screenLayer({ anchor: { at: "scrollbar" }, movesUntil: Infinity, draw: fill("b"), onStop: (why) => stops.push(`b: ${why}`) });
  const lines = ["one", "two", "three"];
  const broken = Object.create(base, { terminal: { get(): never { throw new Error("terminal renamed"); } } });
  const result = base.applyLineResets.call(broken, [...lines]);
  if (JSON.stringify(result) !== JSON.stringify(own(lines))) fail("a throw mid-frame did not hand back pi's result");
  base.applyLineResets.call(broken, [...lines]);
  await Promise.resolve();
  if (stops.length !== 2 || !stops.every((s) => s.includes("terminal renamed"))) fail(`owners told ${JSON.stringify(stops)}, want each once with the reason`);
  if (a.active || b.active || !a.reason?.includes("fell back")) fail(`after the throw: active ${a.active}/${b.active}, reason ${JSON.stringify(a.reason)}`);
  if (clockFrames().size !== 0 || layers() !== 0) fail(`after the throw: ${clockFrames().size} frame owners, ${layers()} layers`);
  if (notices.filter((n) => n.includes("screen fx")).length !== 1) fail(`screen fx notices: ${JSON.stringify(notices)}`);
  if (screenLayerAvailable()) fail("screenLayerAvailable() is true after the patch fell back");
  fx.restore();
}

// PI_TATUI_SAFE=1: unavailable, and a layer does nothing and says why.
{
  process.env.PI_TATUI_SAFE = "1";
  const off = installScreenFx();
  const lines = ["one", "two"];
  const handle = screenLayer({ anchor: { at: "screen" }, draw: fill("x") });
  if (off || screenLayerAvailable() || handle.active || !handle.reason?.includes("PI_TATUI_SAFE=1")) fail(`with PI_TATUI_SAFE=1: installed ${Boolean(off)}, available ${screenLayerAvailable()}, active ${handle.active}, reason ${JSON.stringify(handle.reason)}`);
  if (layers() !== 0 || clockFrames().size !== 0) fail(`with PI_TATUI_SAFE=1: ${layers()} layers, ${clockFrames().size} frame owners`);
  if (JSON.stringify(base.applyLineResets.call(screen(20, 2), [...lines])) !== JSON.stringify(own(lines))) fail("with PI_TATUI_SAFE=1 the screen changed");
  handle.update({ z: 3 });
  handle.remove();
  delete process.env.PI_TATUI_SAFE;
}
attachScreenLayers(undefined);

// A session on pi's screen, then in each mode without one, each with a layer made before pi-tatui's session_start.
for (const mode of ["tui", "rpc", "json", "print"]) {
  layerRegistry().screenless = undefined; // each mode is a new pi process
  const handlers = new Map<string, Function[]>();
  registerChatAnimations({
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    registerEntryRenderer: () => {},
    registerCommand: () => {},
  } as never);
  const stops: string[] = [];
  const early = screenLayer({ anchor: { at: "screen" }, draw: fill("e"), onStop: (why) => stops.push(why) });
  if (!early.active) fail(`${mode}: a layer made before pi-tatui's session_start was refused: ${early.reason}`);
  const { InteractiveMode } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/index.js`);
  const interactive = { ui: { requestRender: () => {} }, extensionWidgetsAbove: new Map(), extensionWidgetsBelow: new Map(), renderWidgets: () => {} };
  const setWidget = (...args: unknown[]) => (mode === "tui" ? InteractiveMode.prototype.setExtensionWidget.apply(interactive, args) : undefined);
  for (const fn of handlers.get("session_start") ?? []) fn({}, { mode, hasUI: true, ui: { theme, notify: () => {}, setWidget } });
  const drawn = { available: screenLayerAvailable(), clicks: screenLayerAvailable({ clicks: true }), early: early.active, toast: toast({ title: "Build", text: "passed", tone: "success" }) };
  if (Object.values(drawn).some((shown) => shown !== (mode === "tui"))) fail(`${mode}: ${JSON.stringify(drawn)}, want each ${mode === "tui"}`);
  if (stops.length !== (mode === "tui" ? 0 : 1)) fail(`${mode}: the early layer heard ${JSON.stringify(stops)}`);
  for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · screen layers: z-order, uncovered cells byte-exact, anchors at 8-160 x 6-50, overlays kept clear, still layers 0 frame owners, remove leaves nothing, clicks on a layer's cells reach it and others reach pi, a throw stops every layer once, unavailable does nothing`);
process.exit(failures.length ? 1 : 0);
