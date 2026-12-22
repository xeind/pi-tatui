// The words the subagent views draw, as hints for the word map (word-tags-format.ts): an agent's key
// and role, its state, how long it ran, its checks. Each list runs left to right along its row, the
// order findHints searches in. A word the width cut off is simply not found.
import { formatDuration } from "./format.ts";
import type { BoardItem } from "./subagent-board.ts";
import type { FinishRecord } from "./subagent-finish.ts";
import { type AgentCall, type AgentState, isExplicitKey } from "./subagent-format.ts";
import { type WordHint, type WordKind, lineCells } from "./word-tags-format.ts";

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

/** What markdownWords reads of a marked token. */
type MarkdownToken = { type: string; text?: string; href?: string; depth?: number; tokens?: MarkdownToken[]; items?: MarkdownToken[] };

/** An inline token's text as pi's Markdown prints it, styles aside. */
const inlineText = (token: MarkdownToken): string => (token.type === "codespan" || !token.tokens ? (token.text ?? "") : token.tokens.map(inlineText).join(""));

/**
 * The words of a markdown text, from the tokens pi's Markdown rendered: inline code, bold text, links
 * and headings, in reading order and with no row, so findHints follows them through the wrapped lines.
 * Each starts where its style starts. Code blocks are the code panel's, not words.
 */
export function markdownWords(tokens: readonly MarkdownToken[]): WordHint[] {
  const words: WordHint[] = [];
  const walk = (token: MarkdownToken) => {
    if (token.type === "code") return;
    if (token.type === "heading") words.push({ kind: "heading", text: inlineText(token).trim(), styled: true, meta: { depth: token.depth ?? 1 } });
    else if (token.type === "codespan") words.push({ kind: "code", text: token.text ?? "", styled: true });
    else if (token.type === "strong") words.push({ kind: "bold", text: inlineText(token).trim(), styled: true });
    else if (token.type === "link") words.push({ kind: "link", text: inlineText(token).trim(), styled: true, meta: { href: token.href ?? "" } });
    // A heading, a bold run and a link are words whole: what is inside them is not walked again.
    if (token.type === "heading" || token.type === "strong" || token.type === "link") return;
    for (const child of [...(token.tokens ?? []), ...(token.items ?? [])]) walk(child);
  };
  for (const token of tokens) walk(token);
  return words;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** pi-tui's editor border rows: dashes, with "↑ N more" or "↓ N more" when it scrolls, or dots when narrow. */
const BORDER = /^(?=.)─*(?: ?[↑↓] \d+ more ?)?─*$|^\.{1,3}$/;
type Shape = "keyword" | "file" | "command";

/** A row's text with the column each of its characters starts at. */
function rowText(line: string): { text: string; cols: number[] } {
  let text = "";
  const cols: number[] = [];
  lineCells(line).forEach((cell, col) => {
    if (!cell) return;
    for (let i = 0; i < cell.length; i++) cols.push(col);
    text += cell;
  });
  return { text, cols };
}

/**
 * The keywords the editor shows, row by row: between its top border (row 0) and its bottom border,
 * the last border row from the bottom (the autocomplete list is below it, and a typed line of dashes
 * above). On each row: an `@file`, the words of `keywords` standing alone, and on the first row a
 * `/command` the text starts with while nothing is scrolled off above. A word inside another (the
 * "deploy" of "/deploy") is the outer one's.
 */
export function inputWords(text: string, lines: readonly string[], keywords: readonly string[]): WordHint[] {
  let end = lines.length - 1;
  while (end > 0 && !BORDER.test(rowText(lines[end]).text)) end--;
  const words = keywords.filter((word) => word.trim());
  const keyword = words.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`, "gu") : undefined;
  const scrolled = rowText(lines[0] ?? "").text.includes("↑");
  const hints: WordHint[] = [];
  for (let row = 1; row < end; row++) {
    const { text: shown, cols } = rowText(lines[row]);
    const found: { at: number; text: string; shape: Shape }[] = [];
    const command = row === 1 && !scrolled ? /^\s*(\/[\w:-]+)/.exec(shown) : null;
    if (command && text.startsWith(command[1])) found.push({ at: shown.indexOf(command[1]), text: command[1], shape: "command" });
    for (const match of shown.matchAll(/(?<!\S)@\S+/g)) found.push({ at: match.index, text: match[0], shape: "file" });
    if (keyword) for (const match of shown.matchAll(keyword)) found.push({ at: match.index, text: match[0], shape: "keyword" });
    found.sort((a, b) => a.at - b.at || b.text.length - a.text.length);
    let after = 0;
    for (const word of found) {
      if (word.at < after) continue;
      after = word.at + word.text.length;
      hints.push({ kind: "keyword", row, text: word.text, from: cols[word.at], meta: { shape: word.shape } });
    }
  }
  return hints;
}

/** A toast's words by its two rows: the title's on row 0, the text's on row 1. */
export type ToastWord = { kind: WordKind; text: string; row: 0 | 1; meta?: Readonly<Record<string, string | number>> };

/** A finish toast's words: key and agent in its title, state, duration and checks in its text. */
export function finishToastWords(record: FinishRecord): ToastWord[] {
  return finishWords(record).map((word) => ({ ...word, row: word.kind === "agent" ? 0 : 1 }));
}
