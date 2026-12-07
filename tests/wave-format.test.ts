import assert from "node:assert/strict";
import { test } from "node:test";
import { WAVE_SHAPES, flatWave, rowWave, waveGlyphs, waveIsQuiet, waveShape } from "../compact-tool-rows/wave-format.ts";

const frame = (shape: number, now: number, cells = 4) => waveGlyphs(shape, cells, now).map((cell) => cell.glyph).join("");
/** Two seconds of a shape, a frame every 40 ms. */
const film = (shape: number) => Array.from({ length: 50 }, (_, tick) => frame(shape, tick * 40));

test("every wave cell is a braille cell with at least one dot in each column, at every moment", () => {
  for (let shape = 0; shape < WAVE_SHAPES.length; shape++) {
    for (const frameText of film(shape)) {
      assert.equal([...frameText].length, 4);
      for (const glyph of frameText) {
        const bits = (glyph.codePointAt(0) ?? 0) - 0x2800;
        assert.ok(bits > 0 && bits <= 0xff, `${WAVE_SHAPES[shape].name}: ${glyph}`);
        assert.ok(bits & 0x47 && bits & 0xb8, `${WAVE_SHAPES[shape].name} leaves a column of ${glyph} empty`);
      }
    }
  }
});

test("each shape moves, and no two shapes play the same film", () => {
  const films = WAVE_SHAPES.map((_, shape) => film(shape));
  for (const [shape, frames] of films.entries()) assert.ok(new Set(frames).size >= 4, `${WAVE_SHAPES[shape].name} has ${new Set(frames).size} frames`);
  for (let a = 0; a < films.length; a++) {
    for (let b = a + 1; b < films.length; b++) {
      const shared = films[a].filter((frameText, tick) => frameText === films[b][tick]).length;
      assert.ok(shared <= 5, `${WAVE_SHAPES[a].name} and ${WAVE_SHAPES[b].name} show the same frame ${shared} times in 50`);
    }
  }
});

test("no two shapes share a frame at any offset in time, so agents running out of step still differ", () => {
  // Every frame a shape shows over 20 s, drawn every 5 ms: an offset between two agents cannot hide in it.
  const frames = WAVE_SHAPES.map((_, shape) => new Set(Array.from({ length: 4_000 }, (_, tick) => frame(shape, tick * 5))));
  for (let a = 0; a < frames.length; a++) {
    for (let b = a + 1; b < frames.length; b++) {
      const shared = [...frames[a]].filter((frameText) => frames[b].has(frameText));
      assert.deepEqual(shared, [], `${WAVE_SHAPES[a].name} and ${WAVE_SHAPES[b].name} share frames`);
    }
  }
});

test("the sine is one dot in each column, rolling to the right", () => {
  const sine = WAVE_SHAPES.findIndex((shape) => shape.name === "sine");
  assert.ok(sine >= 0, "there is a sine shape");
  for (const frameText of film(sine)) {
    for (const glyph of frameText) {
      const bits = (glyph.codePointAt(0) ?? 0) - 0x2800;
      const left = [0x01, 0x02, 0x04, 0x40].filter((dot) => bits & dot).length;
      const right = [0x08, 0x10, 0x20, 0x80].filter((dot) => bits & dot).length;
      assert.deepEqual([left, right], [1, 1], `one dot in each column of ${glyph}`);
    }
  }
});

test("an agent keeps the shape of its place, and places past the last shape start again", () => {
  const last = WAVE_SHAPES.length - 1;
  assert.deepEqual([0, 1, last, last + 1, 2 * last + 3].map(waveShape), [0, 1, last, 0, 1]);
  assert.equal(frame(last + 1, 1_000), frame(0, 1_000));
  assert.notEqual(frame(0, 1_000), frame(1, 1_000));
});

test("agents next to each other differ in shape", () => {
  for (let place = 0; place < 40; place++) assert.notEqual(waveShape(place), waveShape(place + 1));
});

test("the crest of a cell is how high it reaches", () => {
  for (const cell of waveGlyphs(0, 4, 0)) assert.ok(cell.crest >= 0 && cell.crest <= 1);
  assert.equal(waveGlyphs(2, 4, 0).some((cell) => cell.crest === 1), true, "the comet's head is a full column");
});

test("a quiet wave lies flat, and an agent never seen active is not quiet", () => {
  assert.equal(flatWave(4), "⣀⣀⣀⣀");
  assert.equal(waveIsQuiet(undefined, 99_000), false);
  assert.equal(waveIsQuiet(10_000, 39_999), false);
  assert.equal(waveIsQuiet(10_000, 40_000), true);
});

test("a running row's wave says what kind of work runs: out, in, history, a check, or quick local work", () => {
  const name = (wave: ReturnType<typeof rowWave>) => (wave ? `${WAVE_SHAPES[wave.shape].name}${wave.reverse ? " <-" : ""}` : "default");
  assert.equal(name(rowWave("command", "push")), "comet");
  assert.equal(name(rowWave("command", "run", "pr")), "comet", "gh pr sends to the remote");
  assert.equal(name(rowWave("command", "pull")), "comet <-");
  assert.equal(name(rowWave("web")), "comet <-", "a fetch brings data in");
  assert.equal(name(rowWave("command", "commit")), "helix");
  assert.equal(name(rowWave("command", "branch")), "helix");
  assert.equal(name(rowWave("command", "run", "rebase")), "helix");
  assert.equal(name(rowWave("command", "test")), "pulse");
  assert.equal(name(rowWave("command", "fetch")), "comet <-", "curl and gh api bring data in, as a web fetch does");
  for (const verb of ["read", "list", "find", "check", "stage"]) assert.equal(name(rowWave("command", verb)), "ribbon", verb);
  for (const kind of ["file", "search", "edit"]) assert.equal(name(rowWave(kind)), "ribbon", kind);
  assert.equal(name(rowWave("command", "run")), "default", "any other command keeps the running wave");
  assert.equal(name(rowWave("command")), "default", "a group of commands keeps it too");
});
