// Draws the push row's comet wave with Codixel, as a sheet tui-bridge plays in pi.
// Pixels are grey levels: tui-bridge maps grey to the theme (dark to dim, white to accent), so the
// sprite follows the user's theme. 16 by 4 pixels a frame (16 cells by 2 rows in blocks), 24 frames
// that loop: a head with a dithered, fading tail runs right across a floor line.
// Usage: node make_comet_sprite.cjs   (writes comet-16x4.png and a 12x preview next to this file)
const path = require("node:path");
const os = require("node:os");
const P = require(path.join(os.homedir(), ".agents/skills/codixel/core/pixel.js"));

const W = 16;
const H = 4;
const FRAMES = 24;
const grey = (level) => P.rgb(level, level, level);
const ramp = [64, 110, 160, 210, 255].map(grey);

const frames = Array.from({ length: FRAMES }, (_, n) => {
  const buf = new P.Buf(W, H);
  const head = ((n / FRAMES) * (W + 8)) - 4;
  buf.line(0, H - 1, W - 1, H - 1, grey(64));
  buf.field((x, y) => {
    const behind = head - x;
    if (behind < 0 || behind > 7) return null;
    const lift = 1 - behind / 7;
    const top = H - 1 - Math.round(lift * (H - 1));
    return y >= top ? lift * (0.4 + 0.6 * (1 - (y - top) / H)) : null;
  }, ramp);
  return buf;
});

const sheet = P.pack(frames);
P.save(sheet, path.join(__dirname, "comet-16x4.png"));
P.save(sheet.scaled(12), path.join(__dirname, "comet-16x4-preview.png"));
console.log(`comet-16x4.png: ${FRAMES} frames of ${W}x${H}`);
