import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BAR_SETTLE_MS,
  PROMPT_CLAMP_LINES,
  SEND_FADE_MS,
  barSettleAmount,
  clampPromptRows,
  dropPaddingRows,
  matchQueuedKey,
  overflowChipText,
  queuedLine,
  sendFadeAmount,
} from "../compact-tool-rows/message-format.ts";

const START = "\x1b]133;A\x07";
const END = "\x1b]133;B\x07\x1b]133;C\x07";
const fill = (text: string) => `\x1b[48;2;33;36;40m${text}\x1b[49m`;

test("a one-line prompt loses its blank rows and keeps both shell marks, start first", () => {
  const drawn = [START + fill("        "), fill(" fix it "), END + fill("        ")];
  assert.deepEqual(dropPaddingRows(drawn), [START + END + fill(" fix it ")]);
});

test("a longer prompt keeps every text row and moves each mark to the nearest kept row", () => {
  const drawn = [START + fill("     "), fill(" one "), fill(" two "), END + fill("     ")];
  assert.deepEqual(dropPaddingRows(drawn), [START + fill(" one "), END + fill(" two ")]);
});

test("a sent message fades in fast at first and is whole when the fade ends", () => {
  assert.equal(sendFadeAmount(0), 0);
  assert.equal(sendFadeAmount(-20), 0);
  assert.ok(sendFadeAmount(SEND_FADE_MS / 2) > 0.8);
  assert.equal(sendFadeAmount(SEND_FADE_MS), 1);
  assert.equal(sendFadeAmount(60_000), 1);
});

test("pi's waiting-message lines are told apart, and other text is left alone", () => {
  const dim = (text: string) => `\x1b[38;2;144;147;152m${text}\x1b[39m`;
  assert.deepEqual(queuedLine(dim("Steering: use tabs")), { kind: "steering", body: "use tabs" });
  assert.deepEqual(queuedLine(dim("Steering: line one\n\n1. Read file\tnow")), { kind: "steering", body: "line one 1. Read file now" });
  assert.deepEqual(queuedLine(dim("Follow-up: then run the tests")), { kind: "followUp", body: "then run the tests" });
  assert.deepEqual(queuedLine(dim("↳ Option+Up to edit all queued messages")), { kind: "hint", body: "Option+Up to edit all queued messages" });
  assert.equal(queuedLine("Steering the ship"), undefined);
  assert.equal(queuedLine("↳ something else"), undefined);
});

test("rows are kept when the first or last one holds text", () => {
  const drawn = [START + fill(" one "), fill(" two "), END + fill("     ")];
  assert.deepEqual(dropPaddingRows(drawn), drawn);
  assert.deepEqual(dropPaddingRows([fill("   "), fill("   ")]), [fill("   "), fill("   ")]);
});

test("long prompts clamp to two rows, keep trailing shell marks, and report hidden count", () => {
  assert.equal(PROMPT_CLAMP_LINES, 2);
  const short = [START + fill(" one "), END + fill(" two ")];
  assert.deepEqual(clampPromptRows(short), { rows: short, hidden: 0 });
  const long = [START + fill(" one "), fill(" two "), fill(" three "), END + fill(" four ")];
  assert.deepEqual(clampPromptRows(long), { rows: [START + fill(" one "), END + fill(" two ")], hidden: 2 });
  assert.equal(overflowChipText(0), "");
  assert.equal(overflowChipText(1), "+1 line");
  assert.equal(overflowChipText(3), "+3 lines");
});

test("clampPromptRows skips blank rows so an empty line never takes a kept slot", () => {
  const withBlank = [
    START + fill(" 1. In the pi pane: "),
    fill("                    "),
    fill(" ```bash            "),
    fill(" echo hello         "),
    END + fill(" ```                "),
  ];
  assert.deepEqual(clampPromptRows(withBlank), {
    rows: [START + fill(" 1. In the pi pane: "), END + fill(" ```bash            ")],
    hidden: 3,
  });
  assert.equal(overflowChipText(3), "+3 lines");
});

test("a completed prompt bar settles smoothly from 0 to 1 over BAR_SETTLE_MS", () => {
  assert.equal(barSettleAmount(0), 0);
  assert.equal(barSettleAmount(-10), 0);
  assert.ok(barSettleAmount(BAR_SETTLE_MS / 2) > 0.8);
  assert.equal(barSettleAmount(BAR_SETTLE_MS), 1);
  assert.equal(barSettleAmount(10_000), 1);
});

test("matchQueuedKey matches only a prompt whose text matches a queued entry", () => {
  const keys = ["followUp:run the tests", "steering:stop now"];
  assert.equal(matchQueuedKey([START + fill(" old history prompt "), END + fill("   ")], keys), undefined);
  assert.equal(matchQueuedKey([START + fill(" run the "), fill(" tests "), END + fill("   ")], keys), "followUp:run the tests");
});
