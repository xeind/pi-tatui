import assert from "node:assert/strict";
import { test } from "node:test";
import { FADE_MS, fadeAmount, fadeColour, fadeToward } from "../compact-tool-rows/colour-fade.ts";
import { setMotion } from "../compact-tool-rows/frame-clock.ts";

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

test("fadeAmount eases in and out over FADE_MS", () => {
  setMotion("full");
  assert.equal(FADE_MS, 400);
  assert.equal(fadeAmount(0), 0);
  assert.equal(fadeAmount(FADE_MS / 2), 0.5);
  assert.equal(fadeAmount(FADE_MS), 1);
  assert.ok(fadeAmount(100) < 0.25, "slow start");
  assert.ok(fadeAmount(300) > 0.75, "slow end");
});

test("fadeAmount lands at once unless motion is full", () => {
  for (const motion of ["reduced", "off"] as const) {
    setMotion(motion);
    assert.equal(fadeAmount(0), 1, motion);
  }
  setMotion("full");
});

test("fadeToward rests at the first colour, and a second change starts from the colour shown", () => {
  setMotion("full");
  const first = fadeToward(undefined, 0, 1_000, mix);
  assert.equal(fadeColour(first, 1_000, mix), 0);
  const second = fadeToward(first, 100, 1_000, mix);
  assert.equal(fadeColour(second, 1_200, mix), 50);
  assert.equal(fadeToward(second, 100, 1_200, mix), second, "the same target keeps its fade");
  const third = fadeToward(second, 0, 1_200, mix);
  assert.equal(third.from, 50);
  assert.equal(fadeColour(third, 1_600, mix), 0);
});
