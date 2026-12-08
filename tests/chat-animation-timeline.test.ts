import assert from "node:assert/strict";
import { test } from "node:test";
import { clip, easeOut, parallel, sequence, spring, springTo, stagger } from "../compact-tool-rows/chat-animation/timeline.ts";

test("a clip runs from 0 to 1 over its time, and holds at either end", () => {
  const border = clip("border", 140);
  assert.equal(border.ms, 140);
  assert.deepEqual(border.at(-10), { border: 0 });
  assert.deepEqual(border.at(0), { border: 0 });
  assert.deepEqual(border.at(70), { border: easeOut(0.5) });
  assert.deepEqual(border.at(140), { border: 1 });
  assert.deepEqual(border.at(3_600_000), { border: 1 });
});

test("a sequence plays its parts one after another", () => {
  const show = sequence(clip("border", 140), clip("bars", 260));
  assert.equal(show.ms, 400);
  assert.deepEqual(show.at(70), { border: easeOut(0.5), bars: 0 });
  assert.deepEqual(show.at(270), { border: 1, bars: easeOut(0.5) });
  assert.deepEqual(show.at(400), { border: 1, bars: 1 });
});

test("parallel parts start together and last as long as the longest", () => {
  const show = parallel(clip("bars", 260), clip("spark", 200));
  assert.equal(show.ms, 260);
  assert.deepEqual(show.at(100), { bars: easeOut(100 / 260), spark: easeOut(0.5) });
});

test("stagger starts each part a gap after the one before", () => {
  const rows = stagger(100, [clip("a", 200), clip("b", 200), clip("c", 200)]);
  assert.equal(rows.ms, 400);
  assert.deepEqual(rows.at(150), { a: easeOut(0.75), b: easeOut(0.25), c: 0 });
  assert.deepEqual(rows.at(400), { a: 1, b: 1, c: 1 });
});

test("timelines nest, and every name is 1 from the end on", () => {
  const show = sequence(clip("border", 140), parallel(stagger(50, [clip("bar0", 260, spring), clip("bar1", 260, spring)]), clip("spark", 200)));
  assert.equal(show.ms, 140 + 310);
  for (const t of [show.ms, show.ms + 1, show.ms * 100]) assert.deepEqual(show.at(t), { border: 1, bar0: 1, bar1: 1, spark: 1 });
});

test("springTo overshoots its target, then lands on it exactly", () => {
  assert.equal(springTo(0, 10, 0), 0);
  assert.equal(springTo(0, 10, 1), 10);
  assert.equal(springTo(4, 10, 2), 10);
  const samples = Array.from({ length: 99 }, (_, i) => springTo(0, 10, (i + 1) / 100));
  assert.ok(Math.max(...samples) > 10.5, `peak ${Math.max(...samples)}`);
  assert.ok(Math.max(...samples) < 13, `peak ${Math.max(...samples)}`);
});
