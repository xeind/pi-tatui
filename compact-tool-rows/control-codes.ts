// Text from tools, files and subagents, made safe to draw. A terminal acts on the control codes in it:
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

/** `value` with every string in it, at any depth, free of control codes. Parts with none keep their identity. */
export function cleanValue<T>(value: T): T {
  if (typeof value === "string") return withoutControlCodes(value) as T;
  if (Array.isArray(value)) {
    const clean = value.map(cleanValue);
    return clean.some((item, at) => item !== value[at]) ? (clean as T) : value;
  }
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value);
  const clean = entries.map(([key, item]) => [withoutControlCodes(key), cleanValue(item)] as const);
  return clean.some(([key, item], at) => key !== entries[at][0] || item !== entries[at][1]) ? (Object.fromEntries(clean) as T) : value;
}
