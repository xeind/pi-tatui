// The finish line: one transcript line for an agent call of a tracked workflow when it is seen to
// end, as "✓ panel-note  implementer  done 4m 10s · checks pass · 31 calls". It is a custom entry
// (pi.appendEntry), so it stays in the session's history and never reaches the model.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { formatDuration } from "./format.ts";
import { callCount, type AgentCall } from "./subagent-format.ts";

export const FINISH_ENTRY = "subagent-tree:finish";

/** What a finish line shows of one call, as kept in its entry. */
export type FinishRecord = {
  key: string;
  agent?: string;
  state: "done" | "failed";
  ranMs?: number;
  tools?: number;
  /** Only when the call's output ends with a `checks:` line. */
  checks?: "pass" | "fail";
};

/** "pass" or "fail" when the last line of `output` with text on it is `checks: pass` or `checks: fail`. */
export function checksResult(output: string | undefined): "pass" | "fail" | undefined {
  const last = (output ?? "").split("\n").map((line) => line.trim()).filter(Boolean).at(-1);
  return last === "checks: pass" ? "pass" : last === "checks: fail" ? "fail" : undefined;
}

export function finishRecord(call: AgentCall, state: "done" | "failed"): FinishRecord {
  const ranMs = call.startedAt !== undefined && call.endedAt !== undefined ? call.endedAt - call.startedAt : undefined;
  const record: FinishRecord = { key: call.key, agent: call.agent ?? "command", state };
  if (ranMs !== undefined) record.ranMs = ranMs;
  if (call.tools) record.tools = call.tools;
  const checks = checksResult(call.result?.output);
  if (checks) record.checks = checks;
  return record;
}

/** Keys up to this wide line up from one finish line to the next. */
const KEY_COLUMN = 11;
/** A narrow line cuts the key no shorter than this before it gives up and cuts the whole line. */
const KEY_MIN = 4;

/**
 * The line at `width`. Where the full line does not fit, the call count goes first, then the agent
 * name with the separators: "✓ panel-note done 4m 10s checks pass". Then the key is cut, then the line.
 * Like pi's own rows, it keeps one blank cell at each edge: pi's full screen draws its scrollbar
 * over the last cell of the width an entry gets.
 */
export function finishLine(record: FinishRecord, fullWidth: number, theme: Theme): string {
  const width = fullWidth - 1;
  const failed = record.state === "failed";
  const glyph = theme.fg(failed ? "error" : "success", failed ? "✗" : "✓");
  const verb = theme.fg(failed ? "error" : "dim", `${record.state} ${formatDuration(record.ranMs)}`.trimEnd());
  const checks = record.checks && theme.fg(record.checks === "pass" ? "success" : "error", `checks ${record.checks}`);
  const calls = record.tools ? theme.fg("dim", callCount(record.tools)) : undefined;
  const key = record.key;
  const agent = theme.fg("dim", record.agent ?? "command");
  const padded = key + " ".repeat(Math.max(0, KEY_COLUMN - visibleWidth(key)));
  const wide = (tail: (string | undefined)[]) => ` ${glyph} ${padded}  ${agent}  ${[verb, ...tail].filter(Boolean).join(theme.fg("dim", " · "))}`;
  for (const line of [wide([checks, calls]), wide([checks])]) if (visibleWidth(line) <= width) return line;
  const narrow = (name: string) => ` ${glyph} ${name} ${[verb, checks].filter(Boolean).join(" ")}`;
  const room = width - visibleWidth(narrow(""));
  if (visibleWidth(key) <= room) return narrow(key);
  if (room >= KEY_MIN) return narrow(truncateToWidth(key, room, "…"));
  return truncateToWidth(narrow(key), width, "…");
}
