// The scrollbar map (scrollbar-map.ts): marks in pi's transcript scrollbar column, on pi's real full
// screen (TuiAltScreen, createChatViewport) with a transcript of filler rows, a message of yours, tool
// rows that failed or edited a file, a finish line, a compaction and a subagent tree that asks.
//   - every mark is at its entry's first row scaled to pi's scrollbar track, read from what pi painted,
//     in its kind's colour, at heights 6-50 and widths 8-160, scrolled to the end and to the middle;
//   - marks in one cell show the most important kind (error > question > finished > edit > yours >
//     compaction);
//   - pi's thumb is never covered, and every other cell of the screen is pi's own;
//   - a click on a mark scrolls that entry to the top of the transcript, and pi never sees the click;
//     the pointer on a mark shows its label beside it, and off it the label goes;
//   - the label and pi's hovered thumb go when the pane loses focus or the pointer reports nothing
//     for a while (it left the pane), but a drag of the thumb held still goes on;
//   - the map holds still: 0 frame owners at rest;
//   - a renamed private member turns the map off with one notice and a /tatui-status line naming it;
//     with the screen fx patch off (PI_TATUI_SAFE=1) or off pi's full screen, no marks, and the
//     status line says why.
// Usage, from this folder: node --import ./register.mjs check_scrollbar_map.ts
import { CompactionSummaryMessageComponent, ToolExecutionComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { Container, MouseRegion, Spacer, Text, TuiAltScreen, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { installScreenFx } from "../../compact-tool-rows/chat-animation/screen-fx.ts";
import { attachScreenLayers } from "../../compact-tool-rows/chat-animation/screen-layer.ts";
import { Stage } from "../../compact-tool-rows/chat-animation/stage.ts";
import { type RowMark, attachScrollbarMap, markComponent, missingRead, scrollbarMapStatusLines } from "../../compact-tool-rows/scrollbar-map.ts";
import type { MarkKind } from "../../compact-tool-rows/scrollbar-map-format.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
Date.now = () => 1_000_000_000_000;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, unknown> } | undefined>)[Symbol.for("pi-animations.frame-clock")]?.frames.size ?? 0;
const failures: string[] = [];
const fail = (why: string) => failures.push(why);
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");

const fx = installScreenFx();
if (!fx) {
  console.log("FAIL the screen fx patch did not install");
  process.exit(1);
}
attachScreenLayers({ requestRender: () => {}, theme });

// The order the handoff gives, written out here rather than read from the code under test.
const ORDER: MarkKind[] = ["error", "question", "finished", "edit", "yours", "compaction"];
const TOKEN: Record<MarkKind, string> = { error: "error", question: "warning", finished: "success", edit: "accent", yours: "text", compaction: "dim" };
/** What a mark of each kind prints, as the layer stamps it: the stage's run for one cell in its colour. */
const printed = Object.fromEntries(
  ORDER.map((kind) => {
    const stage = new Stage(1, 1);
    stage.layer().put(0, 0, "━", { fg: theme.colors[TOKEN[kind]] });
    return [kind, stage.runs(0, theme.getColorMode())[0].text];
  }),
) as Record<MarkKind, string>;
if (new Set(Object.values(printed)).size !== ORDER.length) fail(`two kinds print the same: ${JSON.stringify(printed)}`);

/** A transcript row pi routes mouse events to: what it got. */
const piGot: string[] = [];
class Probe extends Text {
  handleMouse(event: { type: string }) {
    piGot.push(event.type);
    return { handled: true };
  }
}
/** A view that draws one line per entry of `lines`, each cut to the width: rows that never wrap. */
class Lines {
  private readonly lines: string[];
  constructor(lines: string[]) {
    this.lines = lines;
  }
  render(width: number): string[] {
    return this.lines.map((line) => truncateToWidth(line, width, ""));
  }
  invalidate(): void {}
}
/**
 * A tool row as pi builds one: a spacer, then a shell holding the renderer's view in a MouseRegion.
 * Its view marks one row for each of `marks`, as a row of several calls does.
 */
class ToolRow extends Container {
  constructor(marks: RowMark[], lines: string[]) {
    super();
    this.addChild(new Spacer(1));
    const shell = new Container();
    const view = new Lines(lines);
    markComponent(view, () => marks);
    shell.addChild(new MouseRegion(view, () => undefined));
    this.addChild(shell);
  }
}
class Tagged extends Container {
  constructor(kind: MarkKind, text: string) {
    super();
    const view = new Text(text, 1, 0);
    markComponent(view, () => kind);
    this.addChild(view);
  }
}

const header = new Container();
header.addChild(new Text("pi 1.10.0 header", 1, 0));
const chat = new Container();
// pi's components come from pi's own copy of pi-tui, whose Container type is another declaration.
type Entry = Container | Text;
/** Each marked entry by its index in the chat: the component, and its marks by row inside it. */
const special = new Map<number, { marks: RowMark[]; component: Entry }>();
const add = (i: number, kind: MarkKind, component: unknown) => special.set(i, { marks: [{ kind, row: 0 }], component: component as Entry });
const tool = (i: number, marks: RowMark[], lines: string[]) => special.set(i, { marks: marks.map((mark) => ({ ...mark, row: mark.row + 1 })), component: new ToolRow(marks, lines) });
const compaction = { role: "compactionSummary", summary: "Summary.", tokensBefore: 48_000, timestamp: 0 };
add(5, "yours", new UserMessageComponent("fix the build please"));
tool(12, [{ kind: "error", row: 0 }], [" ✗ bash npm test", "   └ exit 1"]);
tool(20, [{ kind: "edit", row: 0 }], [" ✎ edit src/app.ts"]);
add(30, "finished", new Tagged("finished", "✓ panel-note implementer done"));
tool(31, [{ kind: "error", row: 0 }], [" ✗ bash make"]);
add(40, "compaction", new CompactionSummaryMessageComponent(compaction as never));
add(50, "question", new Tagged("question", "▾ review  1 asking"));
add(58, "yours", new UserMessageComponent("and the docs"));
// A row of several calls in pi's own ToolExecutionComponent, which draws a blank line and then its
// shell without Container.render: its failure and its edit sit 6 rows apart, each marked on its own row.
{
  const marks: RowMark[] = [{ kind: "error", row: 0 }, { kind: "edit", row: 6 }];
  const view = new Lines([" ✗ run false", "   └ exit 1", " ✓ run seq", " ✓ run seq", " ✓ run seq", " ✓ run seq", " ✓ edit /tmp/sbm.txt"]);
  markComponent(view, () => marks);
  const definition = { renderShell: "self", renderCall: () => view };
  const row = new ToolExecutionComponent("bash", "call-61", {}, {}, definition as never, { requestRender() {} } as never, "/tmp");
  special.set(61, { marks: marks.map((mark) => ({ ...mark, row: mark.row + 1 })), component: row as unknown as Entry });
}
for (let i = 0; i < 64; i++) chat.addChild(special.get(i)?.component ?? new Probe(`filler row ${i} with some words`, 1, 0));
const document = new Container();
document.addChild(header);
document.addChild(chat);

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 24, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Text("> editor", 0, 0), footer: new Text("footer", 0, 0) };
const viewport = createChatViewport({ document, ...dock, scrollbar: "auto" });
const full = new Screen(terminal, false);
for (const component of [document, ...Object.values(dock)]) full.addChild(component);
full.setLayoutRoot(viewport.root);
full.start();
const transcript = viewport.transcript;
const handleTerminalInput: (this: Screen, data: string) => void = Reflect.get(full, "handleTerminalInput");
const input = (data: string) => handleTerminalInput.call(full, data);
const notices: string[] = [];
const attach = (tui: object = full) => attachScrollbarMap(tui as never, (message) => notices.push(message));
const detach = () => attachScrollbarMap(undefined);
const status = () => scrollbarMapStatusLines().join("\n");
const anyMark = () => full.getScreenLines().some((line) => plain(line).endsWith("━"));

/** Each marked entry's first row in the whole transcript at `width`, and the transcript's height. */
function starts(width: number): { rows: number; at: Map<number, number> } {
  let row = header.render(width).length;
  const at = new Map<number, number>();
  chat.children.forEach((child, i) => {
    if (special.has(i)) at.set(i, row);
    row += child.render(width).length;
  });
  return { rows: row, at };
}

/** pi's screen without the map, then with it, at `columns` x `rows`, scrolled by `scroll`. */
function screens(columns: number, rows: number, scroll: (() => void) | undefined) {
  terminal.columns = columns;
  terminal.rows = rows;
  detach();
  full.draw();
  transcript.setScrollbarActive(true);
  scroll?.();
  full.draw();
  const own = full.getScreenLines();
  attach();
  full.draw();
  return { own, got: full.getScreenLines() };
}

let checked = 0;
function checkScreen(columns: number, rows: number, scroll: (() => void) | undefined, name: string): void {
  const { own, got } = screens(columns, rows, scroll);
  const last = (line: string) => [...plain(line)].at(-1) ?? "";
  // pi's track, as pi painted it: the rows whose last cell is a scrollbar glyph.
  const track = own.flatMap((line, y) => (/[│┃█]$/.test(plain(line)) && visibleWidth(plain(line)) === columns ? [y] : []));
  const thumb = new Set(track.filter((y) => /[┃█]$/.test(plain(own[y]))));
  const { rows: content, at } = starts(columns);
  const expected = new Map<number, MarkKind>();
  if (track.length && content > track.length) {
    for (const [i, start] of at) {
      for (const { kind, row } of special.get(i)!.marks) {
        const y = track[0] + Math.min(track.length - 1, Math.floor(((start + row) * track.length) / content));
        if (thumb.has(y)) continue;
        const held = expected.get(y);
        if (!held || ORDER.indexOf(kind) < ORDER.indexOf(held)) expected.set(y, kind);
      }
    }
  }
  checked++;
  for (let y = 0; y < rows; y++) {
    const want = expected.get(y);
    const at = `${name} ${columns}x${rows}, row ${y}`;
    if (visibleWidth(got[y]) > columns) fail(`${at}: ${visibleWidth(got[y])} columns`);
    if ([...plain(got[y])].slice(0, -1).join("") !== [...plain(own[y])].slice(0, -1).join("")) fail(`${at}: the map changed a cell left of the scrollbar: ${JSON.stringify(plain(got[y]))} vs ${JSON.stringify(plain(own[y]))}`);
    if (thumb.has(y) && last(got[y]) !== last(own[y])) fail(`${at}: pi's thumb ${last(own[y])} is covered by ${JSON.stringify(last(got[y]))}`);
    if (!want) {
      if (last(got[y]) === "━") fail(`${at}: a mark where none belongs`);
      continue;
    }
    if (!got[y].includes(printed[want])) {
      const shownKind = ORDER.find((kind) => got[y].includes(printed[kind]));
      fail(`${at}: want a ${want} mark, got ${shownKind ? `a ${shownKind} mark` : JSON.stringify(last(got[y]))}`);
    }
  }
}

// Heights 6-50 at 80 columns, at the end and in the middle; widths 8-160 at 24 rows.
for (let rows = 6; rows <= 50; rows++) {
  checkScreen(80, rows, () => transcript.scrollToEnd(), "end");
  checkScreen(80, rows, () => transcript.scrollTo(30, { disableFollow: true }), "middle");
}
for (let columns = 8; columns <= 160; columns++) checkScreen(columns, 24, () => transcript.scrollTo(20, { disableFollow: true }), "middle");

// Merging: at 16 rows the finish line and the failed call after it share a cell, clear of the thumb at the end; the error wins.
{
  screens(80, 16, () => transcript.scrollToEnd());
  const { rows: content, at } = starts(80);
  const height = transcript.viewportHeight;
  const cell = (i: number) => Math.floor(((at.get(i)! + special.get(i)!.marks[0].row) * height) / content);
  if (cell(30) !== cell(31)) fail(`the merge case does not merge: finish line in cell ${cell(30)}, error in ${cell(31)}`);
  const line = full.getScreenLines()[cell(30)];
  if (!line.includes(printed.error) || line.includes(printed.finished)) fail(`a cell with a finish line and an error shows ${JSON.stringify(plain(line))}, want the error mark`);
}

// Click and hover at 80 x 30, scrolled to the end: the thumb is clear of the edit mark.
{
  const { got } = screens(80, 30, () => transcript.scrollToEnd());
  const row = got.findIndex((line) => line.includes(printed.edit));
  if (row < 0) fail("no edit mark to click at 80 x 30");
  else {
    const { at, rows: content } = starts(80);
    const want = Math.min(at.get(20)! + 1, content - transcript.viewportHeight);
    input(`\x1b[<35;80;${row + 1}M`);
    full.draw();
    const hovered = plain(full.getScreenLines()[row]);
    if (!hovered.includes("✎ edit src/app.ts") || !hovered.endsWith("━")) fail(`the pointer on the edit mark shows ${JSON.stringify(hovered)}, want its label beside the mark`);
    input("\x1b[<35;10;2M");
    full.draw();
    if (plain(full.getScreenLines()[row]).includes("src/app.ts")) fail("the label stays after the pointer left the mark");
    // Moves reach pi as well; the click must not.
    if (!piGot.includes("move")) fail("pi did not see the pointer move");
    piGot.length = 0;
    input(`\x1b[<0;80;${row + 1}M`);
    input(`\x1b[<0;80;${row + 1}m`);
    if (transcript.scrollTop !== want) fail(`a click on the edit mark scrolled to ${transcript.scrollTop}, want ${want}`);
    if (piGot.length) fail(`pi saw the click on a mark: ${JSON.stringify(piGot)}`);
    full.draw();
    full.draw();
    if (!plain(full.getScreenLines()[0] ?? "").includes("✎ edit src/app.ts")) fail(`after the click the edit row is not at the top: ${JSON.stringify(full.getScreenLines().slice(0, 3).map(plain))}`);
  }
  if (clockFrames() !== 0) fail(`${clockFrames()} frame owners at rest`);
  // While it draws, /tatui-status adds no line for it: one more pushed the heading off a 30-row screen.
  if (status()) fail(`status while the map draws: ${status()}`);
}

// The pointer leaves the pane from the scrollbar column: the terminal reports nothing, or only a focus out.
{
  const { got } = screens(80, 30, () => transcript.scrollToEnd());
  const row = got.findIndex((line) => line.includes(printed.edit));
  const labelled = () => {
    full.draw();
    return plain(full.getScreenLines()[row]).includes("✎ edit src/app.ts");
  };
  const idle = () => new Promise((resolve) => setTimeout(resolve, 1700));
  const onMark = `\x1b[<35;80;${row + 1}M`;
  input("\x1b[<35;10;2M");
  input(onMark);
  if (!labelled() || !transcript.isScrollbarActive) fail("the pointer on a mark shows no label or no hovered thumb");
  input("\x1b[O");
  if (labelled()) fail("the label stays after the pane lost focus");
  if (transcript.isScrollbarActive) fail("the thumb stays hovered after the pane lost focus");
  input(onMark);
  if (!labelled()) fail("the label does not come back after a focus out");
  await idle();
  if (labelled()) fail("the label stays after the pointer left the pane");
  if (transcript.isScrollbarActive) fail("the thumb stays hovered after the pointer left the pane");

  // A press where the pointer rested still takes the thumb, though pi has hidden its bar by then.
  // The row is one without a mark: with the bar hidden the map draws marks there too, and they take the press.
  transcript.hideTransientScrollbar();
  full.draw();
  const hidden = full.getScreenLines();
  const thumb = got.findIndex((line, y) => /[┃█]$/.test(plain(line)) && !plain(hidden[y]).endsWith("━")) + 1;
  if (!thumb) fail("no thumb row without a mark to press");
  input("\x1b[<35;10;2M");
  input(`\x1b[<35;80;${thumb}M`);
  await idle();
  transcript.hideTransientScrollbar();
  full.draw();
  input(`\x1b[<0;80;${thumb}M`);
  const before = transcript.scrollTop;
  // A drag held still keeps the thumb, and goes on from there.
  await idle();
  if (!transcript.isScrollbarActive) fail("a press on the thumb after a rest, held still, does not keep it");
  input(`\x1b[<32;80;${thumb - 5}M`);
  if (transcript.scrollTop >= before) fail(`a drag after a rest does not scroll: ${before} to ${transcript.scrollTop}`);
  input(`\x1b[<0;80;${thumb - 5}m`);
  await idle();
  if (transcript.isScrollbarActive) fail("the thumb stays hovered after the drag ended outside the pane");
}

// A renamed private member: no marks, one notice, and the status line names it.
{
  if (missingRead({ TuiAltScreen: full, Container: new Container(), MouseRegion: new MouseRegion(new Text("", 0, 0), () => undefined) }) !== undefined) fail("missingRead finds a member missing in pi as it is");
  const renamed = (owner: string, member: string) => {
    const probes: Record<string, object> = { TuiAltScreen: { currentLayout: undefined }, Container: { childLines: undefined }, MouseRegion: { child: undefined } };
    probes[owner] = { [`${member}V2`]: undefined };
    return missingRead(probes as never);
  };
  for (const [owner, member] of [["TuiAltScreen", "currentLayout"], ["Container", "childLines"], ["MouseRegion", "child"]]) {
    if (renamed(owner, member) !== `${owner}.${member}`) fail(`a renamed ${owner}.${member} reads as ${renamed(owner, member)}`);
  }
  const proxy = new Proxy(full, {
    has: (target, key) => key !== "currentLayout" && Reflect.has(target, key),
    get: (target, key) => {
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  notices.length = 0;
  attach(proxy);
  full.draw();
  full.draw();
  await new Promise((resolve) => setTimeout(resolve, 5));
  if (anyMark()) fail("marks drawn with TuiAltScreen.currentLayout renamed");
  if (!status().includes("TuiAltScreen.currentLayout")) fail(`status with a renamed member: ${status()}`);
  if (notices.length !== 1 || !notices[0].includes("TuiAltScreen.currentLayout")) fail(`notices with a renamed member: ${JSON.stringify(notices)}`);
  attach();
}

// Off pi's full screen, and with the screen fx patch off: no marks, and /tatui-status says why.
{
  attach({ mode: "main", terminal, requestRender() {} });
  full.draw();
  if (!status().includes("not on its full screen")) fail(`status on the main screen: ${status()}`);
  fx.restore();
  process.env.PI_TATUI_SAFE = "1";
  installScreenFx();
  attach();
  full.draw();
  if (anyMark()) fail("marks drawn with PI_TATUI_SAFE=1");
  if (!status().includes("PI_TATUI_SAFE=1")) fail(`status with PI_TATUI_SAFE=1: ${status()}`);
  delete process.env.PI_TATUI_SAFE;
  detach();
}
full.stop();
attachScreenLayers(undefined);

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · scrollbar map: ${checked} screens (heights 6-50, widths 8-160) marks at their rows in their colours, pi's thumb and every other cell kept, error wins a shared cell, click scrolls to the entry, hover label, 0 frame owners, renamed member and fallbacks say why`);
process.exit(failures.length ? 1 : 0);
