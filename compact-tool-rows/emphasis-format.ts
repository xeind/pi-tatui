// Colour for bold text in a reply. Pi's themes have a colour for headings, code and links but
// none for bold, so a bold lead-in ("Reload needed:") has the body's colour and is hard to find.
// This works on drawn lines: it follows the style codes and colours the bold runs that have no
// colour of their own, so a bold heading or bold code keeps the colour its theme token gives it.

const STYLE = /\x1b\[([0-9;:]*)m/g;

/**
 * `line` with `on` put where bold text of the default colour begins and `off` where it ends.
 * `on` is a foreground colour code; `off` returns to the default foreground.
 */
export function colorBold(line: string, on: string, off = "\x1b[39m"): string {
  if (!line.includes("\x1b[")) return line;
  let bold = false;
  let colored = false; // The text has a foreground colour that is not ours.
  let ours = false;
  return line.replace(STYLE, (code, list: string) => {
    const params = list === "" ? ["0"] : list.split(";");
    for (let index = 0; index < params.length; index++) {
      const param = params[index];
      const kind = Number(param.split(":")[0]);
      if (kind === 0) bold = colored = ours = false;
      else if (kind === 1) bold = true;
      else if (kind === 22) bold = false;
      else if (kind === 39) colored = ours = false;
      else if ((kind >= 30 && kind <= 37) || (kind >= 90 && kind <= 97)) {
        colored = true;
        ours = false;
      } else if (kind === 38 || kind === 48 || kind === 58) {
        if (kind === 38) {
          colored = true;
          ours = false;
        }
        // "38;5;n" and "38;2;r;g;b" carry their values as further parameters; "38:2::r:g:b" does not.
        if (!param.includes(":")) index += params[index + 1] === "5" ? 2 : params[index + 1] === "2" ? 4 : 0;
      }
    }
    if (bold && !colored && !ours) {
      ours = true;
      return code + on;
    }
    if (!bold && ours) {
      ours = false;
      return code + off;
    }
    return code;
  });
}

/**
 * Read `{ "reply": { "bold": 6 } }` or `{ "reply": { "bold": "mdLink" } }` from the settings
 * file's text: what bold text in a reply is drawn in. A number is one of the terminal's 16 palette
 * colours (6 is its cyan), as a theme file may use; a string is a theme token. Neither is a fixed
 * colour, so bold follows the terminal's theme or pi's. Undefined when unset or neither.
 */
export function parseReplyBold(text: string, tokens: readonly string[]): string | number | undefined {
  try {
    const bold = (JSON.parse(text) as { reply?: { bold?: unknown } } | null)?.reply?.bold;
    if (typeof bold === "number") return Number.isInteger(bold) && bold >= 0 && bold <= 15 ? bold : undefined;
    return typeof bold === "string" && tokens.includes(bold) ? bold : undefined;
  } catch {
    return undefined;
  }
}
