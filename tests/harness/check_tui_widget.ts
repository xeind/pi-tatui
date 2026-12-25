// tuiWidget from pi-tatui/draw, through examples/draw/context-meter.ts with a fake pi:
//   - the widget appears above the editor at session start, at rest, with no frame owner;
//   - update() redraws it, and it asks for frames while its bar eases;
//   - once eased it holds still with 0 frame owners and the clock stopped;
//   - every row fits widths 8-160 while it moves and at rest;
//   - remove() mid-ease, and pi's dispose() mid-ease, each leave 0 frame owners and no timer;
//   - under motion "reduced" and "off" the new share shows at once, still;
//   - in pi's own setExtensionWidget, remove() on a replaced handle leaves the widget that replaced it,
//     and remove() on that one's handle takes it away.
// Usage, from this folder: node --import ./register.mjs check_tui_widget.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { setMotion } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;

const failures: string[] = [];
type Clock = { frames: Map<object, unknown>; timer: unknown };
const frameClock = () => (globalThis as Record<symbol, Clock | undefined>)[Symbol.for("pi-animations.frame-clock")];
const owners = () => frameClock()?.frames.size ?? 0;
const idle = (when: string) => {
  if (owners() !== 0) failures.push(`${when}: ${owners()} frame owners, want 0`);
  if (frameClock()?.timer !== undefined) failures.push(`${when}: the frame clock still runs`);
};

type View = { render(width: number): string[]; dispose?(): void };
type Factory = (tui: { requestRender(): void }, theme: unknown) => View;
type Handler = (event: object, ctx: object) => void;
const handlers = new Map<string, Handler>();
const pi = { on: (name: string, handler: Handler) => handlers.set(name, handler) };
const widgets = new Map<string, Factory | undefined>();
let percent = 20;
const ctx = {
  hasUI: true,
  getContextUsage: () => ({ tokens: percent * 1000, contextWindow: 100_000, percent }),
  ui: { theme, setWidget: (key: string, content: Factory | undefined) => widgets.set(key, content) },
};
let redraws = 0;
const tui = { requestRender: () => redraws++ };
const mount = (): View | undefined => widgets.get("example-context-meter")?.(tui, theme);
const fits = (view: View, when: string) => {
  for (let width = 8; width <= 160; width++) {
    const lines = view.render(width);
    if (lines.length !== 1) failures.push(`${when}, width ${width}: ${lines.length} rows, want 1`);
    for (const line of lines) if (visibleWidth(line) > width) failures.push(`${when}, width ${width}: ${visibleWidth(line)} columns`);
  }
};
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");

(((await import("../../examples/draw/context-meter.ts")) as { default: (pi: unknown) => void }).default)(pi);

// 1. It appears, at rest.
handlers.get("session_start")?.({}, ctx);
let view = mount();
if (!view) failures.push("session_start showed no widget");
else {
  if (!plain(view.render(80)[0]).includes("context 20%")) failures.push(`at start: ${JSON.stringify(plain(view.render(80)[0]))}`);
  idle("at start");

  // 2. It updates, and moves while it eases.
  percent = 60;
  const before = redraws;
  handlers.get("turn_end")?.({}, ctx);
  if (redraws === before) failures.push("update() asked for no redraw");
  const landed = clock;
  const first = view.render(80)[0];
  if (owners() !== 1) failures.push(`easing: ${owners()} frame owners, want 1`);
  clock = landed + 300;
  if (view.render(80)[0] === first) failures.push("the bar does not move while it eases");
  for (const at of [0, 300]) {
    clock = landed + at;
    fits(view, `easing at ${at} ms`);
  }

  // 3. It holds still once eased.
  clock = landed + 700;
  const rest = view.render(80)[0];
  if (!plain(rest).includes("context 60%")) failures.push(`at rest: ${JSON.stringify(plain(rest))}`);
  idle("at rest");
  fits(view, "at rest");
  clock += 60_000;
  if (view.render(80)[0] !== rest) failures.push("moves at rest");
  idle("a minute later");

  // 4. remove() mid-ease leaves no frame owner and clears the widget.
  percent = 90;
  handlers.get("turn_end")?.({}, ctx);
  view.render(80);
  if (owners() !== 1) failures.push(`before remove: ${owners()} frame owners, want 1`);
  handlers.get("session_shutdown")?.({}, ctx);
  if (widgets.get("example-context-meter") !== undefined) failures.push("remove() left the widget above the editor");
  idle("after remove");
  const after = redraws;
  handlers.get("turn_end")?.({}, ctx);
  if (redraws !== after) failures.push("update() after remove() still redraws");
}

// 5. pi's dispose() mid-ease (a replaced or cleared widget) leaves no frame owner.
handlers.get("session_start")?.({}, ctx);
view = mount();
percent = 10;
handlers.get("turn_end")?.({}, ctx);
view?.render(80);
if (owners() !== 1) failures.push(`before dispose: ${owners()} frame owners, want 1`);
view?.dispose?.();
idle("after dispose");
handlers.get("session_shutdown")?.({}, ctx);

// 6. Without full motion a turn's new share shows at once.
for (const motion of ["reduced", "off"] as const) {
  setMotion(motion);
  percent = 10;
  handlers.get("session_start")?.({}, ctx);
  const still = mount();
  still?.render(80);
  percent = 60;
  handlers.get("turn_end")?.({}, ctx);
  const line = plain(still?.render(80)[0] ?? "");
  if (!line.includes("context 60%")) failures.push(`motion ${motion}, after a turn at 60%: ${JSON.stringify(line)}`);
  idle(`motion ${motion}, after a turn`);
  still?.dispose?.();
  handlers.get("session_shutdown")?.({}, ctx);
}
setMotion("full");

// 7. Two widgets under one key, in pi's own widget map.
{
  const { InteractiveMode } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/index.js`);
  const { tuiWidget } = await import("pi-tatui/draw");
  const mode = { ui: tui, extensionWidgetsAbove: new Map<string, View>(), extensionWidgetsBelow: new Map<string, View>(), renderWidgets: () => {} };
  const piCtx = { hasUI: true, ui: { theme, setWidget: (...args: unknown[]) => InteractiveMode.prototype.setExtensionWidget.apply(mode, args) } };
  const show = (word: string) => tuiWidget(piCtx as never, "build", { rows: 1, data: word, draw: (stage, data) => (stage.layer().put(0, 0, data), false) });
  const shown = () => plain(mode.extensionWidgetsAbove.get("build")?.render(20)[0] ?? "");
  const first = show("first");
  const second = show("second");
  first.remove();
  if (shown() !== "second") failures.push(`after remove() on the replaced handle pi shows ${JSON.stringify(shown())}, want "second"`);
  second.update("newer");
  if (shown() !== "newer") failures.push(`the second widget's update() shows ${JSON.stringify(shown())}`);
  second.remove();
  if (mode.extensionWidgetsAbove.size) failures.push("remove() on the shown widget's handle left it above the editor");
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · tuiWidget appears, updates, holds still with 0 frame owners, fits widths 8-160, and leaves no timer when removed`);
process.exit(failures.length ? 1 : 0);
