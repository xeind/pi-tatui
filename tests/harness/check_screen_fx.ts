// Full-screen confetti (confetti-upgrade-plan.md): a guarded wrapper on pi-tui's applyLineResets stamps
// confetti over the visible screen, and /confetti falls back to the in-chat entry when it cannot.
//   - stampRow puts confetti cells into a styled line: every other column keeps its text and its style,
//     the line never passes its width (8-160 columns), and an image line is left alone;
//   - idle, the wrapper returns exactly what pi's applyLineResets returns;
//   - while /confetti plays it changes only the visible rows (the last `rows` lines of a main-screen
//     document), keeps every untouched column's text, never changes the array pi passed in, leaves the
//     alt screen's exit pass alone, appends no chat entry, and costs under 8 ms at p95 on 160 x 50;
//   - from 2500 ms on it is idle again, the frame clock has stopped, and it asked for a last redraw;
//   - /tatui-status lists "screen fx";
//   - a wrapper that throws hands back pi's own result and falls back with one notice, and /confetti
//     then appends the in-chat entry; so does PI_TATUI_SAFE=1, with "screen fx" off.
// Usage, from this folder: node --import ./register.mjs check_screen_fx.ts
import { performance } from "node:perf_hooks";
import { TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { lowestCost, p95 } from "./frame-cost.ts";
import { PI_THEME } from "./pi-release.mjs";
import { CONFETTI_ENTRY, registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import { CONFETTI_MS, PIXEL_GLYPHS } from "../../compact-tool-rows/chat-animation/particles.ts";
import { stampRow } from "../../compact-tool-rows/chat-animation/screen-fx.ts";
import { patchStatusLines, reportPatchesTo } from "../../compact-tool-rows/pi-patches.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(clockFrames(), Date.now());
const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07|\x1b_[^\x1b]*\x1b\\/g, "");
const FLAKE = new RegExp(`[⠀-⣿${PIXEL_GLYPHS.join("")}]`);

// stampRow.
{
  const red = "\x1b[31m";
  const base = `${red}hello world\x1b[0m tail`;
  const out = stampRow(base, [{ x: 2, width: 1, text: "\x1b[33m*\x1b[39m" }], 40);
  if (!plain(out).startsWith("he*lo world tail")) failures.push(`stampRow: ${JSON.stringify(plain(out))}`);
  const afterStar = out.slice(out.indexOf("*") + 1);
  if (!afterStar.slice(0, afterStar.indexOf("lo world")).includes(red)) failures.push("stampRow: the text after a stamped cell lost its colour");
  // Wide glyphs: a run on either half turns the other half to a space, and the columns after stay put.
  for (const [x, want] of [
    [2, "ab* 字cd"],
    [3, "ab *字cd"],
    [8, "ab漢字cd*"],
    [10, "ab漢字cd  *"],
  ] as const) {
    const got = plain(stampRow("ab漢字cd", [{ x, width: 1, text: "*" }], 40));
    if (got !== want) failures.push(`stampRow over a wide glyph at ${x}: ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
  // A combining mark takes no column, whole in one grapheme or cut off from its letter by a style code.
  for (const [line, x, want] of [
    ["aébc", 2, "aé*c"],
    ["ae\x1b[1ḿbc", 2, "aé*c"],
    ["ae\x1b[1ḿbc", 1, "a*bc"],
  ] as const) {
    const got = stampRow(line, [{ x, width: 1, text: "*" }], 40);
    if (plain(got) !== want || visibleWidth(got) !== 4) failures.push(`stampRow with a combining mark, run at ${x}: ${JSON.stringify(plain(got))} (${visibleWidth(got)} columns), want ${JSON.stringify(want)}`);
  }
  // A link open across a run is closed for the run and opened again after it.
  const linked = stampRow("\x1b]8;;https://a.example\x07link text\x1b]8;;\x07", [{ x: 2, width: 1, text: "*" }], 40);
  const afterRun = linked.slice(linked.indexOf("*"));
  if (!linked.slice(0, linked.indexOf("*")).endsWith(`\x1b]8;;\x07\x1b[0m`) || !afterRun.includes("\x1b]8;;https://a.example\x07")) failures.push(`stampRow over a link: ${JSON.stringify(linked)}`);
  const image = "\x1b_Gf=100,a=T;AAAA\x1b\\";
  if (stampRow(image, [{ x: 0, width: 1, text: "*" }], 40) !== image) failures.push("stampRow changed an image line");
  for (let width = 8; width <= 160; width++) {
    const line = `${red}${"word ".repeat(40)}`;
    const runs = [0, 3, width - 1, width + 4].map((x) => ({ x, width: 1, text: "⠿" }));
    if (visibleWidth(stampRow(line, runs, width)) > width) failures.push(`stampRow at width ${width}: ${visibleWidth(stampRow(line, runs, width))} columns`);
  }
}

// A fake pi, and pi-tui's own applyLineResets on the base of its screen classes.
const base = Object.getPrototypeOf(TuiAltScreen.prototype) as { applyLineResets(this: object, lines: string[]): string[] };
const original = base.applyLineResets;
const notices: string[] = [];
reportPatchesTo((message) => notices.push(message));
type Command = { handler: (args: string, ctx: unknown) => unknown };
const load = () => {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, Command>();
  const appended: { customType: string }[] = [];
  const pi = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    registerEntryRenderer: () => {},
    registerCommand: (name: string, command: Command) => commands.set(name, command),
    appendEntry: (customType: string) => appended.push({ customType }),
  };
  let redraws = 0;
  const ui = { theme, notify: () => {}, setWidget: (_key: string, factory?: (tui: object) => unknown) => factory?.({ requestRender: () => redraws++ }) };
  registerChatAnimations(pi as never);
  for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });
  return {
    confetti: async () => commands.get("confetti")?.handler("", { hasUI: true, ui }),
    appended,
    redraws: () => redraws,
    shutdown: () => {
      for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});
    },
  };
};
// pi-tui's own prototype under the fake screen: from pi 1.10.0, applyLineResets calls this.prepareTextLine.
const screen = (columns: number, rows: number) => Object.assign(Object.create(base), { terminal: { columns, rows } });
const chat = (count: number) => Array.from({ length: count }, (_, i) => `\x1b[3${i % 7}m line ${i} of the chat, with some words\x1b[0m`);
const reset = (lines: string[]) => original.call(Object.create(base), [...lines]);

{
  const pi = load();
  if (!patchStatusLines("tui").some((line) => line.includes("screen fx"))) failures.push("/tatui-status does not list screen fx");
  const lines = chat(30);
  const idle = base.applyLineResets.call(screen(80, 20), [...lines]);
  if (JSON.stringify(idle) !== JSON.stringify(reset(lines))) failures.push("idle, the wrapper changed pi's lines");

  await pi.confetti();
  if (pi.appended.length) failures.push(`/confetti appended ${pi.appended.length} entries while the screen fx played`);
  const start = clock;
  clock = start + 500;
  const passed = [...lines];
  const stamped = base.applyLineResets.call(screen(80, 20), passed);
  if (JSON.stringify(passed) !== JSON.stringify(lines)) failures.push("the wrapper changed the array pi passed in");
  const want = reset(lines);
  if (JSON.stringify(stamped.slice(0, 10)) !== JSON.stringify(want.slice(0, 10))) failures.push("confetti landed above the visible rows of a main-screen document");
  if (!stamped.slice(10).some((line) => FLAKE.test(plain(line)))) failures.push("no confetti on the visible rows at 500 ms");
  stamped.forEach((line, row) => {
    if (visibleWidth(line) > 80) failures.push(`row ${row}: ${visibleWidth(line)} columns`);
    const was = [...plain(want[row])];
    [...plain(line)].forEach((char, x) => {
      if (!FLAKE.test(char) && char !== (was[x] ?? " ")) failures.push(`row ${row}, column ${x}: ${JSON.stringify(char)} where the chat had ${JSON.stringify(was[x])}`);
    });
  });
  const exit = Object.assign(screen(80, 20), { altScreenActive: false });
  if (JSON.stringify(base.applyLineResets.call(exit, [...lines])) !== JSON.stringify(want)) failures.push("confetti landed in the alt screen's exit pass");

  const full = chat(50);
  const cost = lowestCost(8, () => {
    const costs: number[] = [];
    for (let ms = 0; ms < CONFETTI_MS; ms += 20) {
      clock = start + ms;
      const begin = performance.now();
      base.applyLineResets.call(screen(160, 50), [...full]);
      costs.push(performance.now() - begin);
    }
    return p95(costs);
  });
  console.log(`frame p95 ${cost.toFixed(2)} ms on 160 x 50`);
  if (cost >= 8) failures.push(`p95 ${cost.toFixed(2)} ms on 160 x 50`);

  for (let ms = 0; ms <= CONFETTI_MS + 200; ms += 40) {
    clock = start + ms;
    tick();
  }
  const before = pi.redraws();
  clock = start + CONFETTI_MS + 400;
  tick();
  if (clockFrames().size) failures.push(`the frame clock still runs after the confetti: ${clockFrames().size}`);
  if (JSON.stringify(base.applyLineResets.call(screen(80, 20), [...lines])) !== JSON.stringify(want)) failures.push("confetti is left on the screen after 2500 ms");
  if (pi.redraws() !== before) failures.push("redraws go on after the confetti");

  // /confetti twice in a row: the second run replaces the first on the frame clock.
  await pi.confetti();
  await pi.confetti();
  if (clockFrames().size !== 1) failures.push(`two quick /confetti runs hold ${clockFrames().size} frame-clock owners`);
  clock += CONFETTI_MS + 400;
  tick();
  tick();

  // A wrapper that throws: pi's own result, one notice, and /confetti falls back to the entry.
  await pi.confetti();
  clock += 300;
  const broken = Object.create(base, { terminal: { get(): never { throw new Error("terminal renamed"); } } });
  if (JSON.stringify(base.applyLineResets.call(broken, [...lines])) !== JSON.stringify(want)) failures.push("a throwing wrapper did not return pi's result");
  await Promise.resolve();
  if (notices.filter((notice) => notice.includes("screen fx")).length !== 1) failures.push(`screen fx notices: ${JSON.stringify(notices)}`);
  await pi.confetti();
  if (pi.appended.at(-1)?.customType !== CONFETTI_ENTRY) failures.push("/confetti did not append the in-chat entry after the screen fx fell back");
  pi.shutdown();
  clock += CONFETTI_MS;
  tick();
}

// PI_TATUI_SAFE=1: no wrapper, "screen fx" off, /confetti appends the entry.
{
  process.env.PI_TATUI_SAFE = "1";
  const pi = load();
  if (base.applyLineResets !== original && JSON.stringify(base.applyLineResets.call(screen(80, 20), chat(5))) !== JSON.stringify(reset(chat(5)))) failures.push("PI_TATUI_SAFE=1 still stamps the screen");
  if (!patchStatusLines("tui").some((line) => /screen fx\s+off \(PI_TATUI_SAFE=1\)/.test(line))) failures.push(`/tatui-status: ${JSON.stringify(patchStatusLines("tui").find((line) => line.includes("screen fx")))}`);
  await pi.confetti();
  if (pi.appended.at(-1)?.customType !== CONFETTI_ENTRY) failures.push("with PI_TATUI_SAFE=1 /confetti did not append the in-chat entry");
  pi.shutdown();
  delete process.env.PI_TATUI_SAFE;
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · screen fx: confetti over the visible screen only, text and styles kept, idle after 2.5 s; a throw or safe mode falls back to the chat entry`);
process.exit(failures.length ? 1 : 0);
