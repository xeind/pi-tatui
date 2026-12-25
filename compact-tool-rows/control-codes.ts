// Text from the model, tools, files, prompts and subagents, made safe to draw. A terminal acts on the control
// codes in it:
// OSC 52 sets the clipboard, others set the title or clear the screen.

/**
 * In order: a string code (OSC, DCS, SOS, PM, APC) with its text, up to its BEL or ST on the same line;
 * a CSI code (colours, cursor moves, clears); any other escape; and any control character left but newline
 * and tab. A string code that never ends loses only its start, so it cannot hide the text after it.
 */
const CONTROL_CODES =
  /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\n]*(?:\x07|\x1b\\|\x9c)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

export function withoutControlCodes(text: string): string {
  return text.replace(CONTROL_CODES, "");
}

/** `text` for one row: no control codes, and a space for each stretch of line breaks and tabs. */
export function singleLine(text: string): string {
  return withoutControlCodes(text).replace(/[\n\t]+/g, " ");
}

/** `value` with every string in it, at any depth, passed through `clean`. Parts that need no change keep their identity. */
export function cleanValue<T>(value: T, clean: (text: string) => string = withoutControlCodes): T {
  if (typeof value === "string") return clean(value) as T;
  if (Array.isArray(value)) {
    const items = value.map((item) => cleanValue(item, clean));
    return items.some((item, at) => item !== value[at]) ? (items as T) : value;
  }
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value);
  const cleaned = entries.map(([key, item]) => [clean(key), cleanValue(item, clean)] as const);
  return cleaned.some(([key, item], at) => key !== entries[at][0] || item !== entries[at][1]) ? (Object.fromEntries(cleaned) as T) : value;
}
