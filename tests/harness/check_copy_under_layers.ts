// Mouse selection and copy under the screen layers (screen-fx.ts), on pi's real full screen
// (TuiAltScreen, createChatViewport) with a transcript, a code panel and a dock of status lines,
// three toasts at the top right and the scrollbar map in the scrollbar column.
//   - a drag across transcript rows a toast covers, ending in the scrollbar column, copies the same
//     text as the same drag with no layer up: no toast or mark glyph, no character missing;
//   - the same for a drag across dock rows (status lines) a toast covers: pi copies those rows
//     from its screen, not from a scroll view's lines;
//   - a drag that starts on a toast's cells, off its ✕, selects as it would with no toast;
//   - a click on a toast's ✕ closes that toast and starts no selection: nothing is copied;
// each with pi-tatui's code copy patch on and with it off. Both of pi's copies count: the one on
// release (copy on select) and the copy key's (hasActiveSelection, copyActiveSelectionToClipboard).
// Usage, from this folder: node --import ./register.mjs check_copy_under_layers.ts
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { installScreenFx } from "../../compact-tool-rows/chat-animation/screen-fx.ts";
import { attachScreenLayers } from "../../compact-tool-rows/chat-animation/screen-layer.ts";
import { registerCodePanel } from "../../compact-tool-rows/code-panel.ts";
import { setMotion } from "../../compact-tool-rows/frame-clock.ts";
import { attachScrollbarMap, markComponent } from "../../compact-tool-rows/scrollbar-map.ts";
import { clearToasts, liveToasts, toast } from "../../compact-tool-rows/toasts.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
Date.now = () => 1_000_000_000_000;
// Toasts rest at once: no slide, no frames.
setMotion("off");
const failures: string[] = [];
const fail = (why: string) => failures.push(why);
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
/** Glyphs only a toast or a mark draws: none may reach the clipboard. */
const LAYER_GLYPHS = /[▌✕━ℹ✓⚠✗]/;

const fx = installScreenFx();
if (!fx) {
  console.log("FAIL the screen fx patch did not install");
  process.exit(1);
}
attachScreenLayers({ requestRender: () => {}, theme });

// The code copy patch, through code-panel.ts as pi-tatui loads it; session_shutdown takes it off.
const handlers = new Map<string, Function[]>();
const pi: any = { on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]) };
registerCodePanel(pi);
const emit = (name: string) => handlers.get(name)?.forEach((fn) => fn({}, { hasUI: true, ui: { theme } }));
emit("session_start");

const words = (i: number) => `row ${i} alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike`;
const document = new Container();
for (let i = 0; i < 40; i++) {
  const row = new Text(words(i), 1, 0);
  // Marks for the scrollbar map, spread down the transcript.
  if (i % 4 === 0) markComponent(row, () => (i % 8 ? "edit" : "error"));
  document.addChild(row);
}
// A code panel in the rows the toasts cover at the end of the transcript, for the code copy patch.
document.addChild(new Markdown("Run this:\n\n```sh\nnpm run build -- --watch --verbose --out dist/app.js\nnpm test\n```\n\nDone.", 1, 0, getMarkdownTheme()));
const status = new Text(Array.from({ length: 6 }, (_, i) => `status ${i} one two three four five six seven eight nine ten eleven twelve`).join("\n"), 0, 0);
const dock = { pendingMessages: new Container(), status, editor: new Text("> editor text", 0, 0), footer: new Text("footer", 0, 0) };

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 100, rows: 16, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
const viewport = createChatViewport({ document, ...dock, scrollbar: "auto" });
/** What pi handed its clipboard on each release. */
const copied: string[] = [];
const full = new Screen(terminal, false, undefined, {
  copySelection: async (text: string) => {
    copied.push(text);
    return true;
  },
});
for (const component of [document, ...Object.values(dock)]) full.addChild(component);
full.setLayoutRoot(viewport.root);
full.start();
full.draw();
viewport.transcript.setScrollbarActive(true);
viewport.transcript.scrollToEnd();
full.draw();
const handleTerminalInput: (this: Screen, data: string) => void = Reflect.get(full, "handleTerminalInput");
const input = (data: string) => handleTerminalInput.call(full, data);
const screen = () => full.getScreenLines().map(plain);

type Point = [x: number, y: number];
/** pi's copy key path: what it says and copies, public on TuiAltScreen. */
const copyKey = full as unknown as { hasActiveSelection(): boolean; copyActiveSelectionToClipboard(): Promise<boolean> };
/**
 * Press at the first point, drag through the rest, release at the last: what pi copied on release,
 * and then what its copy key copies (both hand the text to copySelection before their first await).
 */
function drag(points: Point[]): { selected: string | undefined; copied: string | undefined } {
  full.resetTextSelection();
  copied.length = 0;
  const [first, ...rest] = points;
  input(`\x1b[<0;${first[0] + 1};${first[1] + 1}M`);
  full.draw();
  for (const [x, y] of rest) {
    input(`\x1b[<32;${x + 1};${y + 1}M`);
    full.draw();
  }
  const [x, y] = points.at(-1)!;
  input(`\x1b[<0;${x + 1};${y + 1}m`);
  full.draw();
  const onRelease = copied.at(-1);
  copied.length = 0;
  if (copyKey.hasActiveSelection()) void copyKey.copyActiveSelectionToClipboard();
  return { selected: copied.at(-1), copied: onRelease };
}

function layersUp(): void {
  clearToasts();
  for (const title of ["third toast", "second toast", "first toast"]) toast({ title, text: "a line under the title of this card", tone: "success" });
  attachScrollbarMap(full as never);
  full.draw();
  full.draw();
}
function layersDown(): void {
  clearToasts();
  attachScrollbarMap(undefined);
  full.draw();
  full.draw();
}

/** Rows a toast covers: cells where the screen with toasts differs from pi's own, left of the scrollbar. */
function coveredRows(own: string[], shown: string[]): number[] {
  return shown.flatMap((line, y) => ([...line].slice(0, -1).join("") !== [...own[y]].slice(0, -1).join("") ? [y] : []));
}

let cases = 0;
/** The transcript drag's copy in each mode: the code copy patch must change it, or the panel is not in the drag. */
const transcriptCopy: string[] = [];
function run(mode: string): void {
  layersDown();
  const own = screen();
  layersUp();
  const shown = screen();
  const rows = terminal.rows;
  const columns = terminal.columns;
  const covered = coveredRows(own, shown);
  const transcriptRows = viewport.transcript.viewportHeight;
  const dockTop = own.findIndex((line) => line.startsWith("status 0"));
  const inTranscript = covered.filter((y) => y < transcriptRows);
  const inDock = covered.filter((y) => y >= dockTop && dockTop >= 0);
  if (inTranscript.length < 2 || inDock.length < 1) {
    fail(`${mode}: the setup does not cover both areas: toast rows ${JSON.stringify(covered)}, transcript rows 0-${transcriptRows - 1}, dock from ${dockTop}`);
    return;
  }
  const marks = shown.filter((line) => line.endsWith("━")).length;
  if (!marks) fail(`${mode}: the scrollbar map drew no mark`);
  // A toast card cell off its ✕: the second column of its title row.
  const titleRow = shown.findIndex((line) => line.includes("first toast"));
  const cardX = visibleWidth(shown[titleRow].slice(0, shown[titleRow].indexOf("first toast")));
  const closeX = visibleWidth(shown[titleRow].slice(0, shown[titleRow].indexOf("✕")));

  const drags: { name: string; points: Point[] }[] = [
    {
      name: "across transcript rows under a toast, into the scrollbar column",
      points: [[10, inTranscript[0]], [60, inTranscript[0] + 1], [columns - 1, inTranscript[0] + 2], [columns - 1, Math.min(transcriptRows - 1, inTranscript[0] + 3)]],
    },
    { name: "across dock rows under a toast", points: [[5, inDock[0] - 1], [70, inDock[0]], [columns - 2, Math.min(rows - 1, inDock[0] + 1)]] },
    { name: "starting on a toast's cells", points: [[cardX + 2, titleRow], [cardX - 10, titleRow + 1], [20, titleRow + 2]] },
  ];
  for (const { name, points } of drags) {
    cases++;
    layersDown();
    const want = drag(points);
    layersUp();
    const got = drag(points);
    const at = `${mode}, drag ${name}`;
    if (!want.selected) fail(`${at}: with no layer up it selects nothing; the case tests nothing`);
    if (got.selected !== want.selected) fail(`${at}: selected ${JSON.stringify(got.selected)}, want ${JSON.stringify(want.selected)}`);
    if (got.copied !== want.copied) fail(`${at}: copied ${JSON.stringify(got.copied)}, want ${JSON.stringify(want.copied)}`);
    if (got.copied && LAYER_GLYPHS.test(got.copied)) fail(`${at}: a layer glyph reached the clipboard: ${JSON.stringify(got.copied)}`);
    if (name.startsWith("across transcript")) transcriptCopy.push(got.copied ?? "");
  }

  // A click on the ✕ closes the newest toast and starts no selection.
  cases++;
  layersUp();
  const before = liveToasts().length;
  const click = drag([[closeX, titleRow]]);
  full.draw();
  if (liveToasts().length !== before - 1 || liveToasts().some((each) => each.title === "first toast")) fail(`${mode}: a click on the ✕ left ${liveToasts().length} of ${before} toasts`);
  if (click.selected !== undefined || click.copied !== undefined) fail(`${mode}: a click on the ✕ selected ${JSON.stringify(click.selected)}, copied ${JSON.stringify(click.copied)}`);
  if (Reflect.get(full, "selectionAnchor") !== undefined) fail(`${mode}: a click on the ✕ left pi a selection anchor`);
  layersDown();
}

run("code copy patch on");
emit("session_shutdown");
if (Reflect.get(TuiAltScreen.prototype, Symbol.for("code-panel:original-selection-text"))) fail("the code copy patch is still on after session_shutdown");
run("code copy patch off");
if (transcriptCopy.length === 2 && transcriptCopy[0] === transcriptCopy[1]) fail(`the transcript drag copies the same with the code copy patch on and off: it misses the code panel: ${JSON.stringify(transcriptCopy[0])}`);
full.stop();
fx.restore();
attachScreenLayers(undefined);

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · copy under the screen layers: ${cases} cases (drags across toast rows in the transcript and the dock and into the scrollbar column, a drag from a toast's cells, a click on its ✕), code copy patch on and off, copy equals the copy with no layer up`);
process.exit(failures.length ? 1 : 0);
