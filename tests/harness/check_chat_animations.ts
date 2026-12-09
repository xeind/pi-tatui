// Chat animations (chat-animation-tool-brief.md): an animation is a transcript entry that plays once when
// it lands, then holds its final frame. Checked on a fake clock, through the entry renderer pi-tatui
// registers, for every kind (progress, flow, wave, steps, git, meter, sparkline, tests, diff, agents):
//   - rows change while it plays and are byte-identical from its play time on, at every width 8-160,
//     each row inside its width with no split style code;
//   - an entry from an hour ago (a reopened session) draws its final frame on its first render;
//   - the shared frame clock runs for it only while it plays;
//   - in regular mode an entry above the window draws its final frame (history holds still), and one
//     in the window plays;
//   - a stored spec that is no longer valid, or a renderer that throws, draws one dim row, never a throw;
//   - chatAnimation() refuses a bad spec with one sentence per field and appends nothing.
// Usage, from this folder: node --import ./register.mjs check_chat_animations.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { chatAnimation, registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import { playMs } from "../../compact-tool-rows/chat-animation/draw.ts";
import { drawFrames, setScreenModeSource, setScreenSource } from "../../compact-tool-rows/frame-clock.ts";
import { loadTui, loadedTui } from "../../tui-bridge/paint-frame.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(clockFrames(), Date.now());

type Renderer = (entry: { customType: string; timestamp: string; data?: unknown; id?: string }, options: object, theme: unknown) => { render(width: number): string[]; invalidate(): void };
const renderers = new Map<string, Renderer>();
const appended: { customType: string; data: unknown }[] = [];
const handlers = new Map<string, Function[]>();
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  registerEntryRenderer: (customType: string, renderer: Renderer) => renderers.set(customType, renderer),
  appendEntry: (customType: string, data: unknown) => appended.push({ customType, data }),
  registerCommand: () => {},
};
let redraws = 0;
const ui = { theme, setWidget: (_key: string, factory?: (tui: object) => unknown) => factory?.({ requestRender: () => redraws++ }) };
registerChatAnimations(pi as never);
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const SPEC = { kind: "progress", label: "Indexing the repo", value: 0.72 };

// chatAnimation() appends a valid spec, refuses a bad one.
const accepted = chatAnimation(pi as never, SPEC);
if (!("ok" in accepted) || appended.length !== 1) failures.push(`a valid spec was not appended: ${JSON.stringify(accepted)}`);
const refused = chatAnimation(pi as never, { kind: "progress", label: "", value: 2, color: "#f00" });
if (!("errors" in refused) || refused.errors.length !== 3 || appended.length !== 1) failures.push(`a bad spec: ${JSON.stringify(refused)} (appended ${appended.length})`);
const [{ customType, data }] = appended;
const renderer = renderers.get(customType);
if (!renderer) failures.push(`no renderer for ${customType}`);

// Expanded (Ctrl+O), so a tall entry keeps its final frame; check_compact_replay.ts checks the fold.
const entryAt = (landed: number, entryData: unknown = data) => renderer!({ customType, timestamp: new Date(landed).toISOString(), data: entryData, id: `e${landed}` }, { expanded: true }, theme);

if (renderer) {
  // Playing, then still.
  const landed = clock;
  const view = entryAt(landed);
  const play = playMs(SPEC as never);
  const seen = new Set<string>();
  for (let ms = 0; ms < play; ms += 40) {
    clock = landed + ms;
    seen.add(view.render(80).join("\n"));
  }
  if (seen.size < 3) failures.push(`the entry barely moved while playing: ${seen.size} different frames`);
  clock = landed + play;
  const still = view.render(80).join("\n");
  for (const later of [play + 40, play + 5_000, 3_600_000]) {
    clock = landed + later;
    if (view.render(80).join("\n") !== still) failures.push(`the entry changed ${later} ms after landing`);
  }
  if (!plain(still).includes("72%")) failures.push(`the final frame: ${JSON.stringify(plain(still))}`);

  // A reopened session: the first render of an hour-old entry is the final frame.
  clock = landed + 3_600_000;
  const restored = entryAt(landed).render(80).join("\n");
  if (restored !== still) failures.push(`a restored entry draws ${JSON.stringify(plain(restored))}`);

  // Widths, while playing and at rest.
  for (const at of [0, play / 2, play + 1_000]) {
    for (let width = 8; width <= 160; width++) {
      clock = landed + at;
      for (const line of entryAt(landed).render(width)) {
        if (visibleWidth(line) > width) failures.push(`width ${width} at ${at} ms: ${visibleWidth(line)} columns`);
        if (/\[[0-9;]*m/.test(plain(line))) failures.push(`width ${width} at ${at} ms: a split style code`);
      }
    }
  }

  // The frame clock runs while it plays, then stops.
  clock = 2_000_000_000_000;
  const fresh = entryAt(clock);
  fresh.render(80);
  if (clockFrames().size === 0) failures.push("no frames run while the entry plays");
  redraws = 0;
  for (let ms = 0; ms <= play + 120; ms += 40) {
    clock += 40;
    tick();
  }
  if (redraws === 0) failures.push("the playing entry asked pi for no redraw");
  if (clockFrames().size !== 0) failures.push(`${clockFrames().size} frame owners still run after the play time`);

  // Regular mode: an entry that is not in the window draws its final frame at once.
  setScreenModeSource(() => "regular");
  setScreenSource(() => ({ lines: ["some other line"], top: 0 }));
  clock = 3_000_000_000_000;
  const scrolled = entryAt(clock);
  scrolled.render(80);
  const held = scrolled.render(80).join("\n");
  if (held !== still) failures.push(`in regular mode an entry above the window draws ${JSON.stringify(plain(held))}`);
  // ...and one still in the window plays, from its first frame on.
  clock = 3_100_000_000_000;
  const inWindow = entryAt(clock);
  const first = inWindow.render(80);
  setScreenSource(() => ({ lines: [...first], top: 0 }));
  clock += 300;
  const next = inWindow.render(80);
  if (first.join("\n") === still || next.join("\n") === still || next.join("\n") === first.join("\n")) failures.push("in regular mode an entry in the window does not play");
  setScreenModeSource(() => "fullscreen");

  // A stored spec that is no longer valid, and a theme that throws: one dim row, no throw.
  try {
    const stale = entryAt(clock, { spec: { kind: "progress", label: "Old", value: 7 } }).render(80);
    if (stale.length !== 1 || !plain(stale[0]).includes("value")) failures.push(`a stale spec draws ${JSON.stringify(stale.map(plain))}`);
    const broken = renderer({ customType, timestamp: new Date(clock).toISOString(), data, id: "broken" }, { expanded: false }, {
      fg: () => {
        throw new Error("theme changed");
      },
    }).render(80);
    if (broken.length !== 1) failures.push(`a throwing renderer drew ${broken.length} rows`);
  } catch (error) {
    failures.push(`the renderer threw: ${(error as Error).message}`);
  }
}

// Every kind: accepted, plays, holds from its play time on, draws its final frame restored, fits 8-160.
const KINDS = [
  SPEC,
  { kind: "progress", label: "Migrations", done: 3, total: 5, color: "success" },
  { kind: "flow", nodes: ["edit", "test", "commit", "push"], label: "the change on its way", color: "mdLink" },
  { kind: "wave", shape: "comet", label: "Uploading the build", durationMs: 2_000 },
  { kind: "wave", shape: "ekg", label: "Waiting on the review", cells: 6 },
  { kind: "steps", label: "Release", steps: [{ title: "Bump the version", status: "done" }, { title: "Run the suite", status: "failed" }, { title: "Tag and push", status: "active" }, { title: "Publish notes", status: "pending" }, { title: "Tweet", status: "skipped" }] },
  { kind: "git", op: "push", branch: "main", range: "1413b23..f79512c" },
  { kind: "git", op: "pull", branch: "main", result: "rejected" },
  { kind: "git", op: "merge", branch: "feature/login" },
  { kind: "meter", label: "Context", value: 680_000, max: 1_000_000, unit: "tokens" },
  { kind: "sparkline", label: "Build time", values: [42, 40, 44, 39, 51, 47, 38, 36, 35, 33, 31, 29], unit: "s", color: "mdLink" },
  { kind: "tests", passed: 41, failed: 2, skipped: 3, label: "auth suite" },
  { kind: "tests", passed: 7, failed: 0 },
  { kind: "diff", file: "compact-tool-rows/chat-animation/draw.ts", added: 66, removed: 4 },
  { kind: "agents", label: "Review team", agents: [{ role: "scout", state: "done" }, { role: "reviewer", state: "working" }, { role: "verifier", state: "asking" }, { role: "oracle", state: "queued" }, { role: "worker", state: "failed" }] },
  { kind: "kpi", columns: [{ label: "Revenue", value: 12_400, sub: "+8% week" }, { label: "Uptime", value: "99.98%", sub: "30 days" }, { label: "Errors", value: 3.5 }] },
  { kind: "kpi", columns: [{ label: "Users", value: 1_204 }, { label: "Churn", value: "1.2%" }, { label: "NPS", value: 61 }, { label: "MRR", value: "$48K" }], celebrate: true },
  { kind: "segments", label: "Disk", parts: [{ label: "logs", value: 30, token: "warning" }, { label: "db", value: 45 }, { label: "cache", value: 10, token: "mdLink" }], max: 100, high: 70, crit: 90, unit: "GB" },
  { kind: "segments", label: "Budget", parts: [{ label: "spent", value: 3 }], celebrate: true },
  { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }, { label: "Size", value: "1.2 MB" }, { label: "Build", value: "2m 14s" }], footer: "shipped 14:02", celebrate: true },
  {
    kind: "dashboard",
    title: "SESSION",
    status: { label: "HIGH", token: "warning" },
    kpis: [{ label: "CONTEXT", value: 412_000, sub: "of 1M" }, { label: "COST", value: "$4.82" }],
    bar: { label: "CONTEXT, BY PART", parts: [{ label: "files", value: 210 }, { label: "chat", value: 44 }], max: 1000, high: 700, crit: 900, unit: "K" },
    table: { title: "TOOLS BY TIME", column: "TIME", unit: "s", highlight: 0, inspect: "bash · 74 calls", rows: [{ label: "bash", value: 412, trend: [3, 5, 9] }, { label: "read", value: 188 }] },
    chart: { title: "CONTEXT", values: [40, 62, 75, 90], threshold: 800, unit: "K", from: "-20", to: "now" },
    events: [{ time: "13:35:36", text: "verify.sh exit 0", token: "success" }],
    celebrate: true,
  },
  { kind: "card", title: "A card with a title as long as forty ch", rows: [{ label: "Only row", value: "a value of forty characters, exactly so" }], color: "success" },
];
let kinds = 0;
// Twice: drawn by hand before tui has loaded, then through tui (the meter and the sparkline paint with it).
for (const pass of ["before tui", "with tui"]) {
if (pass === "before tui" && loadedTui()) failures.push("tui had loaded before the hand-drawn pass");
if (pass === "with tui" && !(await loadTui())) failures.push("tui did not load");
for (const spec of KINDS) {
  const name = `${spec.kind}${"shape" in spec ? ` ${spec.shape}` : ""} (${pass})`;
  const before = appended.length;
  const result = chatAnimation(pi as never, spec);
  if (!("ok" in result) || appended.length !== before + 1) {
    failures.push(`${name} refused: ${JSON.stringify(result)}`);
    continue;
  }
  kinds++;
  const stored = appended[appended.length - 1].data;
  const landed = (clock = 4_000_000_000_000 + kinds * 100_000);
  const view = entryAt(landed, stored);
  const play = playMs(spec as never);
  if (!(play > 0 && play <= 3_000)) failures.push(`${name} plays for ${play} ms`);
  const frames = new Set<string>();
  for (let ms = 0; ms < play; ms += 40) {
    clock = landed + ms;
    frames.add(view.render(80).join("\n"));
  }
  if (frames.size < 3) failures.push(`${name} barely moved: ${frames.size} frames`);
  clock = landed + play;
  const rest = view.render(80).join("\n");
  clock = landed + 3_600_000;
  if (view.render(80).join("\n") !== rest) failures.push(`${name} changed after its play time`);
  if (entryAt(landed, stored).render(80).join("\n") !== rest) failures.push(`${name} restored is not its final frame`);
  for (const at of [0, play / 2, play]) {
    for (let width = 8; width <= 160; width++) {
      clock = landed + at;
      for (const line of entryAt(landed, stored).render(width)) {
        if (visibleWidth(line) > width) failures.push(`${name} at width ${width}: ${visibleWidth(line)} columns`);
        if (/\[[0-9;]*m/.test(plain(line))) failures.push(`${name} at width ${width}: a split style code`);
      }
    }
  }
}
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${kinds} specs of every kind play once then hold; restored, scrolled away and broken entries draw still; widths 8-160`);
process.exit(failures.length ? 1 : 0);
