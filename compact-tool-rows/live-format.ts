// Pure logic for what a running tool line shows about the call's live state: its output so far,
// how long it has been silent, and what kind of command it is. index.ts draws the results.
import { landsAtOnce, loopMs } from "../tui-bridge/frame-clock.ts";
import { withoutControlCodes } from "./control-codes.ts";

/** What is known about a running call's output. Pi sends the output so far as a snapshot, not as pieces. */
export type LiveOutput = {
  /** When the output last changed; undefined before any output. */
  lastOutputAt: number | undefined;
  lines: number;
  /** The newest line that is not blank, without control codes. */
  latestLine: string;
  latestLineAt: number;
  /** The line `latestLine` replaced, and when that one arrived; empty and 0 before a second line. */
  previousLine: string;
  previousLineAt: number;
  /** The line count at each change, oldest first, for the last SAMPLE_WINDOW_MS. */
  samples: { at: number; lines: number }[];
};

const SAMPLE_WINDOW_MS = 30_000;

export function newLiveOutput(): LiveOutput {
  return { lastOutputAt: undefined, lines: 0, latestLine: "", latestLineAt: 0, previousLine: "", previousLineAt: 0, samples: [] };
}

/**
 * Take the output so far into `live`. `totalLines` is pi's own count when it has cut the text to its
 * tail. Returns whether anything changed, which is what counts as "the command printed something".
 */
export function recordOutput(live: LiveOutput, text: string, totalLines: number | undefined, now: number): boolean {
  const shown = text.split("\n").map((line) => withoutControlCodes(line.slice(line.lastIndexOf("\r") + 1)).trim());
  while (shown.length > 0 && shown[shown.length - 1] === "") shown.pop();
  const lines = totalLines ?? shown.length;
  const latest = shown[shown.length - 1] ?? "";
  if (lines === live.lines && latest === live.latestLine) return false;
  if (latest !== live.latestLine) {
    live.previousLine = live.latestLine;
    live.previousLineAt = live.latestLineAt;
    live.latestLineAt = now;
  }
  live.lines = lines;
  live.latestLine = latest;
  live.lastOutputAt = now;
  live.samples.push({ at: now, lines });
  while (live.samples.length > 1 && live.samples[1].at <= now - SAMPLE_WINDOW_MS) live.samples.shift();
  return true;
}

/** What a command printed, from its result's text: pi adds "(no output)", a note of what it cut, and how the command ended. */
export function printedOutput(text: string): string {
  return text
    .replace(/(?:^|\n+)Command (?:exited with code \d+|aborted|timed out after [^\n]*|terminated without an exit code)$/, "")
    .replace(/\n+\[Showing (?:last|lines) [^\n]*\]$/, "")
    .replace(/^\(no output\)$/, "");
}

/** How long the newest line's changed characters fade out, then ease in: 280 ms in all. */
export const TAIL_FADE_OUT_MS = 100;
export const TAIL_EASE_IN_MS = 180;
export const TAIL_CHANGE_MS = TAIL_FADE_OUT_MS + TAIL_EASE_IN_MS;

/** `out` fades an old character toward the border colour; `in` eases a new one from emphasis (1) to rest (0). */
export type TailRun = { text: string; tone: "rest" | "out" | "in"; amount: number };

const easeOut = (t: number): number => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;

/**
 * The tail `sinceMs` after `latest` replaced `previous` (which came `gapMs` earlier): the characters
 * that differ by position fade out, then ease in. A line sooner than TAIL_CHANGE_MS after the one before
 * skips the fade-out and starts weaker, so fast output does not flash. `fadeOut: false` where the old
 * line stays in view (the opened box).
 */
export function tailRuns(previous: string, latest: string, changedMs: number, gapMs: number, fadeOut = true): TailRun[] {
  // Reduced or no motion: the new line shows at rest at once.
  const sinceMs = landsAtOnce() ? Number.POSITIVE_INFINITY : changedMs;
  const before = [...previous];
  const after = [...latest];
  const changed = (chars: string[], other: string[], at: number) => chars[at] !== other[at];
  const quick = gapMs < TAIL_CHANGE_MS;
  const fades = fadeOut && !quick && before.some((_, at) => changed(before, after, at));
  const runs: TailRun[] = [];
  const push = (text: string, tone: TailRun["tone"], amount: number) => {
    const last = runs[runs.length - 1];
    if (last && last.tone === tone && last.amount === amount) last.text += text;
    else runs.push({ text, tone, amount });
  };
  if (fades && sinceMs < TAIL_FADE_OUT_MS) {
    const amount = easeOut(sinceMs / TAIL_FADE_OUT_MS);
    before.forEach((char, at) => (changed(before, after, at) ? push(char, "out", amount) : push(char, "rest", 0)));
    return runs;
  }
  const into = sinceMs - (fades ? TAIL_FADE_OUT_MS : 0);
  const peak = quick ? Math.max(0, gapMs) / TAIL_CHANGE_MS : 1;
  const amount = into >= TAIL_EASE_IN_MS ? 0 : peak * (1 - easeOut(into / TAIL_EASE_IN_MS));
  after.forEach((char, at) => (amount > 0 && changed(after, before, at) ? push(char, "in", amount) : push(char, "rest", 0)));
  return runs;
}

/** Lines printed in each of the last `buckets` spans of `bucketMs`, oldest first. */
export function outputRates(live: LiveOutput, now: number, buckets: number, bucketMs: number): number[] {
  const linesAt = (time: number) => {
    let lines = 0;
    for (const sample of live.samples) {
      if (sample.at > time) break;
      lines = sample.lines;
    }
    return lines;
  };
  return Array.from({ length: buckets }, (_, bucket) => {
    const end = now - (buckets - 1 - bucket) * bucketMs;
    return Math.max(0, linesAt(end) - linesAt(end - bucketMs));
  });
}

const EIGHTHS = "▁▂▃▄▅▆▇█";

/** One block cell for a rate between 0 and `full`: the lowest block when nothing is printed. */
export function meterCell(rate: number, full: number): string {
  if (rate <= 0 || full <= 0) return EIGHTHS[0];
  return EIGHTHS[Math.min(7, Math.max(1, Math.ceil((rate / full) * 7)))];
}

/** Braille dot bits of one cell's left and right column, from the bottom row up. */
const BAR_LEFT = [0x40, 0x04, 0x02, 0x01];
const BAR_RIGHT = [0x80, 0x20, 0x10, 0x08];

/** Rates as filled braille bars, two bars to a cell, each 0 to 4 dots high. An odd last rate gets an empty partner. */
export function sparkCells(rates: number[], full: number): string {
  const height = (rate: number | undefined) => (!rate || full <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((rate / full) * 4))));
  let out = "";
  for (let index = 0; index < rates.length; index += 2) {
    let bits = 0;
    for (let row = 0; row < height(rates[index]); row++) bits |= BAR_LEFT[row];
    for (let row = 0; row < height(rates[index + 1]); row++) bits |= BAR_RIGHT[row];
    out += String.fromCodePoint(0x2800 + bits);
  }
  return out;
}

/** A running command counts as silent once it has printed nothing for this long. */
export const SILENT_AFTER_MS = 2_500;

/** How long a call has printed nothing, or 0 while that is under SILENT_AFTER_MS. */
/** The line count stays lit this long after the last output, then dims. */
export const LINE_COUNT_LIT_MS = 1_500;

/** "· 1 line", "· 111 lines": how much a running command has printed. */
export function lineCount(lines: number): string {
  return `· ${lines} line${lines === 1 ? "" : "s"}`;
}

export function silentFor(live: LiveOutput, startedAt: number | undefined, now: number): number {
  const since = live.lastOutputAt ?? startedAt;
  if (since === undefined) return 0;
  const quiet = now - since;
  return quiet >= SILENT_AFTER_MS ? quiet : 0;
}

/** Nerd Font volume_off (U+F0581): one cell wide, as pi-tui measures it. */
export const SILENT_MARK = "\u{F0581}";

/** The mark alone, or the mark and "5s" once output has come: before that the silence equals the timer beside it. */
export function silentLabel(quietMs: number, printed: boolean): string {
  return printed ? `${SILENT_MARK} ${Math.floor(quietMs / 1000)}s` : SILENT_MARK;
}

const INPUT_PROMPT = /(\?|\[y\/n\]|\(y\/n\)|\(yes\/no[^)]*\)|password[^:]*:|passphrase[^:]*:|press (any key|enter)[^.]*)[\s:]*$/i;

/** Whether an output line looks like a question the command waits on. A guess from its wording. */
export function asksForInput(line: string): boolean {
  return INPUT_PROMPT.test(line);
}

const TEST_COMMAND = /(^|[\s;&|(])(pytest|jest|vitest|mocha|rspec|phpunit|cargo\s+(nextest|test)|go\s+test|node\s+--test|deno\s+test|bun\s+test|(npm|pnpm|yarn)\s+(run\s+)?test)(?![\w-])/;

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command);
}

const TEST_PASSED = /^\s*(✓|✔|ok \d+|PASS +\S|--- PASS)|\.\.\. ok$|\bPASSED\b/;
const TEST_FAILED = /^\s*(✗|✖|✕|×|not ok \d+|FAIL +\S|--- FAIL)|\.\.\. FAILED$|\bFAILED\b/;
const PYTEST_PROGRESS = /^(?:\S+\.py\s+([.FEsxX]+)(?:\s+\[\s*\d+%\])?|([.FEsxX]+)\s+\[\s*\d+%\])$/;
/** The headings under which a runner tells its failures again: node:test, cargo and rspec, pytest, vitest. */
const FAILURES_RETOLD = /^(?:✖ failing tests:|[Ff]ailures:|=+ (?:FAILURES|ERRORS|short test summary info) =+|\s*⎯+ Failed Tests \d+ ⎯+)$/;
/** What starts a new run after them. */
const RUN_START = /^(?:running \d+ tests?|=+ test session starts =+|\s*RUN\s+v\d.*)$/;
/** mocha marks a failure with its number, and lists the numbers again after its totals. */
const MOCHA_FAILED = /^\s{2,}(\d+)\) \S/;
const MOCHA_TOTALS = /^\s+\d+ (?:passing|failing)\b/;
/** node:test opens a suite with ▶ and repeats its name with ✔ or ✖ to close it: that line is no test. */
const SUITE_LINE = /^(\s*)([▶✔✖]) (.*?)(?: \([\d.]+ms\))?$/;

/**
 * Tests passed and failed so far, counted from the lines the common runners print for each test:
 * pytest progress rows, node:test, jest, vitest, mocha, TAP, cargo test and go test -v.
 */
export function testCounts(text: string): { passed: number; failed: number } {
  let passed = 0;
  let failed = 0;
  let retold = false;
  let mochaFailed = 0;
  const openSuites = new Set<string>();
  for (const raw of withoutControlCodes(text).split("\n")) {
    const line = raw.trimEnd();
    if (RUN_START.test(line)) retold = false;
    else if (FAILURES_RETOLD.test(line)) retold = true;
    if (retold || line.startsWith("test result:")) continue;
    const suite = SUITE_LINE.exec(line);
    if (suite) {
      const name = suite[1] + suite[3];
      if (suite[2] === "▶") openSuites.add(name);
      else if (openSuites.delete(name)) continue;
    }
    if (MOCHA_TOTALS.test(line)) mochaFailed = Infinity;
    else if (Number(MOCHA_FAILED.exec(line)?.[1]) === mochaFailed + 1) {
      mochaFailed++;
      failed++;
    }
    const progress = PYTEST_PROGRESS.exec(line);
    if (progress) {
      for (const mark of progress[1] ?? progress[2]) {
        if (mark === ".") passed++;
        else if (mark === "F" || mark === "E") failed++;
      }
    } else if (TEST_FAILED.test(line)) failed++;
    else if (TEST_PASSED.test(line)) passed++;
  }
  return { passed, failed };
}

const GIT_TRANSFER = /(^|[\s;&|(])git\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*?(push|pull|fetch|clone)\b(?:\s+-[^\s;&|]*)*\s*(?!\d*[<>])([^\s;&|]*)/;

/** The transfer a git command makes with a remote, and the remote it names (origin when it names none). */
export function gitTransfer(command: string): { action: string; remote: string } | undefined {
  const match = GIT_TRANSFER.exec(command);
  if (!match) return undefined;
  const named = match[3] && match[2] !== "clone" ? match[3] : "origin";
  return { action: match[2], remote: named };
}

/** Where the pulse is on a wire of `cells` at `ms`: it crosses once every WIRE_PASS_MS. */
const WIRE_PASS_MS = 1_200;
export function wirePulse(ms: number, cells: number): number {
  return Math.floor(((loopMs(ms) % WIRE_PASS_MS) / WIRE_PASS_MS) * cells);
}

/** The line count and size in bytes of a file being written. */
export function writeSize(content: string): { lines: number; bytes: number } {
  return { lines: content.split("\n").length, bytes: new TextEncoder().encode(content).length };
}

/** "512B", "3.2KB", "1.4MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const kilobytes = (bytes / 1024).toFixed(1);
  if (Number(kilobytes) < 1024) return `${kilobytes}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
