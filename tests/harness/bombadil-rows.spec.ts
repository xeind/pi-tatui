// Bombadil spec for fuzz_rows_host.ts: pi-display's tool rows under random keys, clicks and resizes.
// Run (from this folder; Bombadil 0.8.0 lives in ~/dev/demo.site):
//   ~/dev/demo.site/node_modules/.bin/bombadil terminal test --specification bombadil-rows.spec.ts \
//     --time-limit 1m --exit-on-violation --columns 74 --rows 30 --output-path /tmp/rows.bin \
//     -- node --import ./register.mjs fuzz_rows_host.ts
import { always, next } from "@antithesishq/bombadil";
import { CharSet } from "@antithesishq/bombadil/actions";
import { extract, weighted } from "@antithesishq/bombadil/terminal";
import { typeFromSet } from "@antithesishq/bombadil/terminal/defaults/actions";

export { noReplacementChars } from "@antithesishq/bombadil/terminal/defaults";

const screen = extract((state) => Array.from({ length: state.grid.size.rows }, (_, row) => state.grid.rowText(row)));

/** P1: a split colour code (the "[0m" after "…" seen on 2026-12-04 and 2026-12-05) never shows as text. */
export const noVisibleStyleCodes = always(() => (screen.current ?? []).every((row) => !/\[[0-9;]*m/.test(row)));

/**
 * P2: no row wraps. The host writes `rows=N cols=W` on line N, right after its N rows; a row wider than
 * the terminal wraps onto a second line and pushes the footer below line N. A frame drawn for another
 * size is not judged: right after a resize the terminal reflows the old frame before the host redraws
 * (2026-12-05: a 115-column frame reflowed to 79 columns read as a wrap; a 29-row frame scrolled up
 * in a 24-row terminal read as one too).
 */
const frame = extract((state) => {
  for (let at = 0; at < state.grid.size.rows; at++) {
    const footer = /^rows=(\d+) cols=(\d+)\s*$/.exec(state.grid.rowText(at));
    if (footer) return { at, count: Number(footer[1]), current: Number(footer[2]) === state.grid.size.columns && Number(footer[1]) < state.grid.size.rows };
  }
  return undefined;
});
export const noRowWraps = always(
  next(() => {
    const drawn = frame.current;
    return !drawn?.current || drawn.count === drawn.at;
  }),
);

const keys = (chars: string) => typeFromSet(CharSet.fromLiterals(...chars.split("")));

export const play = weighted([
  [30, keys("abcdefghijklmnopqr")],
  [30, keys("1123")],
  [4, keys("sg")],
  [3, keys("t")],
  [25, { Click: { row: [0, 29], column: [0, 60] } }],
  [3, { Resize: { rows: [10, 40], columns: [30, 120] } }],
]);
