// PI_TATUI_DEBUG_TUI=1 underlines the cells tui paints in red: escape codes only, so no width changes.

const ON = "\x1b[4m\x1b[58;2;255;0;0m";
const OFF = "\x1b[24m\x1b[59m";
/** Red, for a tuiWidget's frame. */
export const DEBUG_RED = "\x1b[38;2;255;0;0m";

export function tuiDebugMarks(): boolean {
  return process.env.PI_TATUI_DEBUG_TUI === "1";
}

export function tuiMarkCodes(): { on: string; off: string } {
  return tuiDebugMarks() ? { on: ON, off: OFF } : { on: "", off: "" };
}

export function markTui(text: string): string {
  return text && tuiDebugMarks() ? `${ON}${text}${OFF}` : text;
}
