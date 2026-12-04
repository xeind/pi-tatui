import assert from "node:assert/strict";
import { test } from "node:test";
import { colorBold, parseReplyBold } from "../compact-tool-rows/emphasis-format.ts";

const B = "\x1b[1m";
const UNB = "\x1b[22m";
const ON = "<on>";
const OFF = "<off>";
const paint = (line: string) => colorBold(line, ON, OFF);

test("bold text of the default colour is coloured, and the colour ends with the bold", () => {
  assert.equal(paint(`- ${B}Reload needed:${UNB} run it`), `- ${B}${ON}Reload needed:${UNB}${OFF} run it`);
  assert.equal(paint("plain"), "plain");
  assert.equal(paint(`${B}to the end`), `${B}${ON}to the end`);
});

test("bold text that has a colour of its own keeps it", () => {
  const heading = `\x1b[38;2;245;162;132m${B}What changed${UNB}\x1b[39m`;
  assert.equal(paint(heading), heading);
  assert.equal(paint(`\x1b[1;34mblue bold\x1b[0m`), `\x1b[1;34mblue bold\x1b[0m`);
  assert.equal(paint(`\x1b[38:2::1:2:3m${B}x${UNB}`), `\x1b[38:2::1:2:3m${B}x${UNB}`);
});

test("code inside bold keeps its colour, and the bold colour comes back after it", () => {
  const code = `\x1b[38;5;110m/reload\x1b[39m`;
  assert.equal(paint(`${B}run ${code} now${UNB}.`), `${B}${ON}run \x1b[38;5;110m/reload\x1b[39m${ON} now${UNB}${OFF}.`);
});

test("a reset ends everything; a 256-colour value of 1 is not read as bold", () => {
  assert.equal(paint(`${B}a\x1b[0mb`), `${B}${ON}a\x1b[0mb`);
  assert.equal(paint(`\x1b[48;5;1mred band\x1b[49m`), `\x1b[48;5;1mred band\x1b[49m`);
  assert.equal(paint(`\x1b[38;2;1;1;1mx\x1b[39m`), `\x1b[38;2;1;1;1mx\x1b[39m`);
});

test("the bold colour is read from the settings text as a theme token or a terminal palette colour", () => {
  const tokens = ["accent", "syntaxString"];
  assert.equal(parseReplyBold('{"reply":{"bold":"syntaxString"}}', tokens), "syntaxString");
  assert.equal(parseReplyBold('{"reply":{"bold":6}}', tokens), 6, "a terminal palette colour");
  assert.equal(parseReplyBold('{"reply":{"bold":16}}', tokens), undefined);
  assert.equal(parseReplyBold('{"reply":{"bold":2.5}}', tokens), undefined);
  assert.equal(parseReplyBold('{"reply":{"bold":"#abbd7c"}}', tokens), undefined, "a token, not a colour");
  assert.equal(parseReplyBold('{"reply":{"bold":"green"}}', tokens), undefined);
  assert.equal(parseReplyBold('{"colors":{}}', tokens), undefined);
  assert.equal(parseReplyBold("not json", tokens), undefined);
});
