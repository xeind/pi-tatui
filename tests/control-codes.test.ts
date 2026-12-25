import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanValue, singleLine, withoutControlCodes } from "../compact-tool-rows/control-codes.ts";

test("withoutControlCodes removes each kind of code and keeps the text around it", () => {
  for (const [what, code] of Object.entries({
    "OSC ended by BEL": "\x1b]52;c;QQ==\x07",
    "OSC ended by ST": "\x1b]52;c;QQ==\x1b\\",
    "C1 OSC": "\x9d52;c;QQ==\x9c",
    DCS: "\x1bP1;2q#0\x1b\\",
    APC: "\x1b_Gf=100;QQ==\x1b\\",
    colour: "\x1b[38;2;1;2;3m",
    clear: "\x1b[2J",
    "C1 clear": "\x9b2J",
    "terminal reset": "\x1bc",
    "character set": "\x1b(B",
    "carriage return": "\r",
    backspace: "\b",
    "escape before a code": "\x1b\x1b[2J",
  })) assert.equal(withoutControlCodes(`a${code}b`), "ab", what);
});

test("withoutControlCodes keeps newlines, tabs and text a code never ends", () => {
  assert.equal(withoutControlCodes("a\n\tb 日本語 👩‍💻 é"), "a\n\tb 日本語 👩‍💻 é");
  assert.equal(withoutControlCodes("a\x1b]52;c;QQ==\nnext line"), "a52;c;QQ==\nnext line");
  assert.equal(withoutControlCodes("a\x1b["), "a");
  assert.doesNotMatch(withoutControlCodes("\x1b\x1b]52;c;x\x1b[\x9b\x1b"), /[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
});

test("cleanValue cleans strings at any depth and keeps what needs no change", () => {
  assert.deepEqual(cleanValue({ path: "a\x07", edits: [{ oldText: "\x1b[2Jb" }], "k\x07": 1, on: true, none: null }), { path: "a", edits: [{ oldText: "b" }], k: 1, on: true, none: null });
  const plain = { path: "a", edits: [{ oldText: "b" }] };
  assert.equal(cleanValue(plain), plain);
  assert.equal(cleanValue(plain, singleLine), plain);
  assert.deepEqual(cleanValue({ steps: [{ title: "a\x1b[2J\n\tb" }] }, singleLine), { steps: [{ title: "a b" }] });
});

test("singleLine leaves out control codes and turns line breaks and tabs into one space", () => {
  assert.equal(singleLine("a\x1b]52;c;QQ==\x07\r\n\tb\tc  d"), "a b c  d");
});
