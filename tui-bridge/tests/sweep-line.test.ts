import assert from "node:assert/strict";
import { test } from "node:test";
import { parseColor } from "@earendil-works/pi-tui";
import { loadTui } from "../paint-frame.ts";
import { SHIMMER_STEPS } from "../shimmer-level.ts";
import { tuiSweep } from "../sweep-line.ts";

const colors = Array.from({ length: SHIMMER_STEPS + 1 }, () => parseColor("#808080"));
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");

test("a character made of several code points is left to the caller, which draws it whole", async () => {
  await loadTui();
  for (const text of ["👍🏽 merged the fix", "deploy 🇫🇮 site", "cafe\u0301 ok"]) assert.equal(tuiSweep(text, 0, colors, "truecolor"), undefined, text);
});

test("a character pi and tui measure differently is left to the caller", async () => {
  await loadTui();
  for (const text of ["half a flag 🇫 here", "a vowel sign \u1173 alone"]) assert.equal(tuiSweep(text, 0, colors, "truecolor"), undefined, text);
});

test("wide characters and lone emoji keep their text and cells", async () => {
  await loadTui();
  for (const text of ["npm test", "読み込み中 📦 ビルド"]) assert.equal(plain(tuiSweep(text, 0, colors, "truecolor") ?? "").trimEnd(), text);
});
