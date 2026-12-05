// A sample sheet of what tui-bridge can draw: each row is a tui feature, painted into tui cells
// and printed through `cellsToLines`, the same path a pi widget takes. 25 frames a second.
// Usage, from this folder: node --import ../pi-display/tests/harness/register.mjs samples.ts [seconds]
// Ctrl+C stops it; it stops by itself after `seconds` (default 30).
import * as tui from "tui";
import { paintFrame } from "./paint-frame.ts";
import { cellsToLines } from "./widget.ts";

const ACCENT = 0x85a8da;
const DIM = 0x5c6370;
const WARNING = 0xe5c07b;
const COLUMNS = 32;
const LABEL = 26;
const seconds = Number(process.argv[2] ?? 30);

const styles = tui.createStyles();
const started = Date.now();
const mix = (a: number, b: number, t: number): number => {
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};
const hex = (color: number): `#${string}` => `#${color.toString(16).padStart(6, "0")}`;

type Sample = { label: string; rows: number; draw: (frame: tui.Frame, time: number) => void };

const breath = tui.createSpring(0.3);
const wave = tui.createCanvas("braille");
const ball = tui.createSpring(0, { stiffness: 120, damping: 9 });
const blocks = tui.createCanvas("blocks");
const fill = tui.createTransition(0, { duration: 600, easing: tui.easeOut });
const history: number[] = [];
let level = 0.5;

const samples: Sample[] = [
  {
    label: "canvas braille + spring",
    rows: 1,
    draw(frame, time) {
      breath.to(Math.sin((time / 4000) * 2 * Math.PI) > 0 ? 1 : 0.25);
      breath.update(frame);
      wave.resize(COLUMNS, 1);
      const mid = (wave.height - 1) / 2;
      let previous: [number, number] | undefined;
      for (let x = 0; x < wave.width; x++) {
        const y = Math.round(mid - Math.sin(x / 3 - time / 450) * mid * breath.value);
        if (previous) wave.line(previous[0], previous[1], x, y, ACCENT);
        previous = [x, y];
      }
      tui.drawCanvas(frame, { x: 0, y: 0, columns: COLUMNS, rows: 1 }, wave);
    },
  },
  {
    label: "canvas braille, 2 rows",
    rows: 2,
    draw(frame, time) {
      wave.resize(COLUMNS, 2);
      for (let x = 0; x < wave.width; x++) {
        for (const [offset, color] of [[0, ACCENT], [Math.PI, DIM]] as const) {
          const y = Math.round(((Math.sin(x / 5 - time / 500 + offset) + 1) / 2) * (wave.height - 1));
          wave.set(x, y, color);
        }
      }
      tui.drawCanvas(frame, { x: 0, y: 0, columns: COLUMNS, rows: 2 }, wave);
    },
  },
  {
    label: "canvas blocks + spring",
    rows: 2,
    draw(frame, time) {
      // Every 1.2 s the ball's target jumps to the other side; the spring overshoots and settles.
      ball.to(Math.floor(time / 1200) % 2 === 0 ? 0 : 1);
      ball.update(frame);
      blocks.resize(COLUMNS, 2);
      blocks.rect(0, 3, COLUMNS, 1, DIM);
      blocks.circle(2 + ball.value * (COLUMNS - 5), 1.5, 1.5, ACCENT);
      tui.drawCanvas(frame, { x: 0, y: 0, columns: COLUMNS, rows: 2 }, blocks);
    },
  },
  {
    label: "sparkline",
    rows: 1,
    draw(frame) {
      level = Math.max(0.05, Math.min(1, level + (Math.random() - 0.5) * 0.25));
      history.push(level);
      if (history.length > COLUMNS) history.shift();
      tui.drawSparkline(frame, { x: 0, y: 0, columns: COLUMNS, rows: 1 }, history, { min: 0, max: 1, style: { fg: hex(ACCENT) } });
    },
  },
  {
    label: "meter + transition",
    rows: 1,
    draw(frame, time) {
      // A step of progress every 0.8 s, eased in 600 ms; it starts again when full.
      const step = Math.floor(time / 800) % 9;
      fill.to(step / 8);
      if (step === 0 && fill.value > 0.9) fill.set(0);
      fill.update(frame);
      tui.drawMeter(frame, { x: 0, y: 0, columns: COLUMNS, rows: 1 }, fill.value, { style: { fg: hex(ACCENT) }, track: { fg: hex(mix(DIM, 0, 0.5)) } });
    },
  },
  {
    label: "shader",
    rows: 2,
    draw(frame) {
      tui.drawShader(frame, { x: 0, y: 0, columns: COLUMNS, rows: 2 }, (x, y, t) => {
        const swell = (Math.sin(x / 4 - t * 2.5) + Math.sin(y / 1.5 + t)) / 4 + 0.5;
        return mix(0x1e2127, swell > 0.75 ? WARNING : ACCENT, Math.max(0, Math.min(1, swell)));
      });
    },
  },
];

const height = samples.reduce((sum, sample) => sum + sample.rows + 1, 0);
const timer = setInterval(() => {
  const time = Date.now() - started;
  const out: string[] = [];
  for (const sample of samples) {
    const cells = tui.createCells(COLUMNS, sample.rows);
    sample.draw(paintFrame(tui, cells, styles, { time }), time);
    cellsToLines(cells, styles).forEach((line, row) => {
      const label = row === 0 ? sample.label : "";
      out.push(`  \x1b[2m${label.padEnd(LABEL)}\x1b[22m${line}\x1b[K`);
    });
    out.push("\x1b[K");
  }
  process.stdout.write(`\x1b[H${out.join("\n")}`);
  if (time > seconds * 1000) stop();
}, 40);

function stop(): void {
  clearInterval(timer);
  process.stdout.write(`\x1b[${height + 1};1H\x1b[?25h\n`);
  process.exit(0);
}
process.on("SIGINT", stop);
process.stdout.write("\x1b[2J\x1b[?25l");
