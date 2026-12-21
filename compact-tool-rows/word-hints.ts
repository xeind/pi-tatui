// The words the subagent views draw, as hints for the word map (word-tags-format.ts): an agent's key
// and role, its state, how long it ran, its checks. Each list runs left to right along its row, the
// order findHints searches in. A word the width cut off is simply not found.
import { formatDuration } from "./format.ts";
import type { BoardItem } from "./subagent-board.ts";
import type { FinishRecord } from "./subagent-finish.ts";
import { type AgentCall, type AgentState, isExplicitKey } from "./subagent-format.ts";
import type { WordHint, WordKind } from "./word-tags-format.ts";

/** A finish line's words, or a finish toast's: key, agent, state, duration, checks. */
export function finishWords(record: FinishRecord, row = 0): WordHint[] {
  const meta = { key: record.key };
  const words: WordHint[] = [{ kind: "agent", row, text: record.key, meta }];
  words.push({ kind: "agent", row, text: record.agent ?? "command", meta: { ...meta, agent: record.agent ?? "command" } });
  words.push({ kind: "state", row, text: record.state, meta });
  const ran = formatDuration(record.ranMs);
  if (ran) words.push({ kind: "duration", row, text: ran, meta: { ...meta, ms: record.ranMs ?? 0 } });
  if (record.checks) words.push({ kind: "checks", row, text: `checks ${record.checks}`, meta: { ...meta, checks: record.checks } });
  return words;
}

/**
 * An agent's row in the subagent tree: its role, its key when the row leads with it, the state its
 * note names (failed, asking), and how long it ran.
 */
export function agentRowWords(call: AgentCall, state: AgentState, row: number, now: number): WordHint[] {
  const meta = { key: call.key };
  const words: WordHint[] = [{ kind: "agent", row, text: call.agent ?? "command", meta: { ...meta, agent: call.agent ?? "command" } }];
  if (isExplicitKey(call.key)) words.push({ kind: "agent", row, text: call.key, meta });
  const note = state === "failed" ? (call.result?.status ?? "failed") : state === "asking" ? "asking" : undefined;
  if (note) words.push({ kind: "state", row, text: note, meta });
  const ran = state === "queued" || call.startedAt === undefined ? undefined : (call.endedAt ?? now) - call.startedAt;
  const ranText = formatDuration(ran);
  if (ranText) words.push({ kind: "duration", row, text: ranText, meta: { ...meta, ms: ran ?? 0 } });
  return words;
}

/** An opened agent panel's title: "implementer · done · model". */
export function panelTitleWords(call: AgentCall, state: AgentState, row: number): WordHint[] {
  return [
    { kind: "agent", row, text: call.agent ?? "command", meta: { key: call.key } },
    { kind: "state", row, text: state, meta: { key: call.key } },
  ];
}

/** The board's lines: each workflow's busiest call's key and role, an asking state, and the time. */
export function boardWords(items: readonly BoardItem[], shown: number): WordHint[] {
  return items.slice(0, shown).flatMap((item, row) => {
    const meta = { key: item.key, workflow: item.name };
    const words: WordHint[] = [];
    if (item.state === "asking") words.push({ kind: "state", row, text: "asking", meta });
    else {
      if (isExplicitKey(item.key) && item.key !== item.name) words.push({ kind: "agent", row, text: item.key, meta });
      words.push({ kind: "agent", row, text: item.agent, meta: { ...meta, agent: item.agent } });
    }
    const ran = formatDuration(item.ranMs);
    if (ran) words.push({ kind: "duration", row, text: ran, meta: { ...meta, ms: item.ranMs ?? 0 } });
    return words;
  });
}

/** A toast's words by its two rows: the title's on row 0, the text's on row 1. */
export type ToastWord = { kind: WordKind; text: string; row: 0 | 1; meta?: Readonly<Record<string, string | number>> };

/** A finish toast's words: key and agent in its title, state, duration and checks in its text. */
export function finishToastWords(record: FinishRecord): ToastWord[] {
  return finishWords(record).map((word) => ({ ...word, row: word.kind === "agent" ? 0 : 1 }));
}
