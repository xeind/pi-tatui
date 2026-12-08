// How long each command took in earlier runs, kept in a file so a running command can show its
// usual duration. Off until a pi session with a screen starts, so tests never write the file.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { DURATIONS_FILE, LEGACY_DURATIONS_FILE, readPath } from "./settings-path.ts";
import { usualDuration, withDuration, type DurationHistory } from "./time-format.ts";

/** Where runs are written: pi-tatui-durations.json. Reads fall back to compact-tool-rows-durations.json until it exists. */
export const DURATION_HISTORY_PATH = `${getAgentDir()}/${DURATIONS_FILE}`;

let history: DurationHistory | undefined;

function readHistory(): DurationHistory {
  try {
    const path = readPath(getAgentDir(), DURATIONS_FILE, LEGACY_DURATIONS_FILE, existsSync);
    const parsed: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as DurationHistory) : {};
  } catch {
    return {}; // A file caught half-written or damaged starts the history again.
  }
}

/** Start keeping the history: read the file. */
export function loadDurationHistory(): void {
  history = readHistory();
}

/** The command's usual duration in ms, when the history is on and knows the command well enough. */
export function usualFor(command: string): number | undefined {
  return history ? usualDuration(history, command) : undefined;
}

/**
 * Add one finished run. The file is read again first, so runs recorded by other pi panes are kept,
 * and it is replaced in one step, so no pane reads half a file.
 */
export function recordRun(command: string, ms: number): void {
  if (!history || !command) return;
  history = withDuration(readHistory(), command, ms);
  try {
    const partial = `${DURATION_HISTORY_PATH}.${process.pid}.partial`;
    writeFileSync(partial, JSON.stringify(history));
    renameSync(partial, DURATION_HISTORY_PATH);
  } catch {
    // The history is a convenience: a disk that cannot be written must not break the tool rows.
  }
}
