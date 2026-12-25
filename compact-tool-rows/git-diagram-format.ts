// Pure logic for git operation classification and git output parsing.
// Drawing lives in git-diagram.ts so every state can be unit-tested without a terminal.
import { commandWords, operands, splitOutsideQuotes } from "./command-format.ts";

export type GitOpKind = "commit" | "push" | "pull" | "branch" | "rebase" | "chained" | "pr";

export type GitCommandSpec = {
  op: GitOpKind;
  remote: string;
  branch: string;
  forced: boolean;
  isMerge: boolean;
  isPull: boolean;
  isDraftPr: boolean;
  prAction: "create" | "merge" | "other";
};

export type GitOutcome = {
  kind: "ok" | "forced" | "rejected" | "merge" | "conflict" | "draft" | "error";
  branch?: string;
  hash?: string;
  files?: number;
  added?: number;
  deleted?: number;
  range?: string;
  prNumber?: string;
  note?: string;
};

/** The options of each subcommand whose value is the next word. */
const VALUED_OPTIONS: Record<string, string[]> = {
  commit: ["-m", "-am", "--message", "-F", "--file"],
  push: ["-o", "--push-option"],
  pull: ["-X", "-s", "--strategy", "--strategy-option", "--depth"],
  fetch: ["--depth"],
  rebase: ["-X", "-s", "--strategy", "--strategy-option", "--onto", "-x", "--exec"],
  merge: ["-m", "-F", "--file", "-X", "-s", "--strategy", "--strategy-option"],
  "cherry-pick": ["-m", "--mainline", "-X", "--strategy", "--strategy-option"],
};
const GIT_SUBCOMMANDS = new Set(["commit", "push", "pull", "fetch", "switch", "checkout", "branch", "rebase", "merge", "cherry-pick"]);
/** The options that make `git branch` list branches, whatever its operands. */
const BRANCH_LISTING = /^(?:-a|--all|-l|--list|-v|--verbose|-r|--remotes|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format)(?:=|$)/;

/** Whether `git <sub> <args>` moves no commit and makes no branch: a dry run, an abort, a deleted branch, restored files. */
function leavesHistoryAlone(sub: string, args: string[]): boolean {
  const has = (option: RegExp) => args.some((arg) => option.test(arg));
  if (has(/^--dry-run$/) || (sub === "push" && has(/^-n$/))) return true;
  if (sub === "merge" || sub === "rebase" || sub === "cherry-pick") return has(/^--(?:abort|quit)$/);
  if (sub === "branch") return has(/^(?:-d|-D|--delete)$/);
  return sub === "checkout" && has(/^(?:--|\.)$/);
}

function classifySingle(segment: string): GitCommandSpec | undefined {
  const words = commandWords(segment);
  if (words[0] === "gh" && words[1] === "pr" && /^(?:create|merge|edit|ready)$/.test(words[2] ?? "")) {
    const sub = words[2];
    return {
      op: "pr",
      remote: "origin",
      branch: "",
      forced: false,
      isMerge: sub === "merge",
      isPull: false,
      isDraftPr: words.includes("--draft"),
      prAction: sub === "create" ? "create" : sub === "merge" ? "merge" : "other",
    };
  }

  if (words[0] !== "git") return undefined;
  let at = 1;
  while (words[at]?.startsWith("-")) at += words[at] === "-C" || words[at] === "-c" ? 2 : 1;
  const sub = words[at] ?? "";
  if (!GIT_SUBCOMMANDS.has(sub)) return undefined;
  const valued = VALUED_OPTIONS[sub] ?? [];
  const args = words.slice(at + 1).filter((_, i, all) => !valued.includes(all[i - 1]));
  const has = (option: RegExp) => args.some((arg) => option.test(arg));
  const positional = operands(args);
  if (leavesHistoryAlone(sub, args)) return undefined;

  if (sub === "commit") {
    return { op: "commit", remote: "origin", branch: "", forced: has(/^--amend$/), isMerge: false, isPull: false, isDraftPr: false, prAction: "other" };
  }
  if (sub === "push") {
    const forced = has(/^(?:-f|--force|--force-with-lease(?:=.*)?)$/);
    const remote = positional[0] ?? "origin";
    const branch = positional[1] ?? "";
    return { op: "push", remote, branch, forced, isMerge: false, isPull: false, isDraftPr: false, prAction: "other" };
  }
  if (sub === "pull" || sub === "fetch") {
    const remote = positional[0] ?? "origin";
    const branch = positional[1] ?? "";
    return { op: "pull", remote, branch, forced: false, isMerge: false, isPull: sub === "pull", isDraftPr: false, prAction: "other" };
  }
  if (sub === "switch" || sub === "checkout" || sub === "branch") {
    // Only show branch diagram when creating/switching to a named branch (not `git branch -a` listing)
    if (sub === "branch" && has(BRANCH_LISTING)) return undefined;
    const branch = positional[positional.length - 1] ?? "";
    if (!branch) return undefined;
    return { op: "branch", remote: "origin", branch, forced: false, isMerge: false, isPull: false, isDraftPr: false, prAction: "other" };
  }
  return { op: "rebase", remote: "origin", branch: positional[0] ?? "", forced: false, isMerge: sub === "merge", isPull: false, isDraftPr: false, prAction: "other" };
}

/** Classify a shell command into a git diagram spec, or undefined if not a git mutation/transfer. */
export function classifyGitCommand(command: string): GitCommandSpec | undefined {
  const specs = splitOutsideQuotes(command, false).map(classifySingle).filter((s): s is GitCommandSpec => s !== undefined);
  // A push is what the others lead to; without one, the last step is where the command ends.
  const push = specs.filter((s) => s.op === "push").at(-1);
  if (push && specs.some((s) => s.op === "commit")) return { ...push, op: "chained" };
  return push ?? specs.at(-1);
}

/** What git printed after a push's "To <remote>" line, where its ref lines stand; a fetch prints lines like them under "From <remote>". */
function pushReport(output: string): string {
  return /^To \S.*$([^]*)/m.exec(output)?.[1] ?? "";
}

/** Whether a push reported that its refs moved, or had nothing to move. */
function pushLanded(output: string): boolean {
  if (/^Everything up-to-date$/m.test(output)) return true;
  return /^ [ +*-] (?:\[[^\]]+\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,})\s/m.test(pushReport(output));
}

/** Parse real git stdout/stderr into structured outcome details with safe fallbacks. */
export function parseGitOutcome(
  spec: GitCommandSpec,
  output: string,
  failed: boolean,
  interrupted: boolean,
): GitOutcome {
  if (interrupted) return { kind: "error", note: "interrupted" };
  const clean = output.replace(/\x1b\[[0-9;?:]*[A-Za-z]/g, "");

  const commitHead = /^\[([^\s\]]+)(?: \(root-commit\))? ([0-9a-f]{7,})\]/m.exec(clean);
  const stat = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(clean);
  const rangeMatch = /([0-9a-f]{7,}\.\.\.?[0-9a-f]{7,})/.exec(clean);
  const pushedRef = /^\s*(?:[*+!-] )?(?:\[[^\]]+\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,})\s+\S+ -> (\S+)/m.exec(pushReport(clean) || clean);
  const prMatch = /(?:pull\/|#)(\d+)/.exec(clean);

  const base: GitOutcome = {
    kind: failed ? "error" : "ok",
    branch: commitHead?.[1] || spec.branch || (spec.op === "push" || spec.op === "chained" ? pushedRef?.[1] : undefined),
    hash: commitHead?.[2] || undefined,
    files: stat ? Number(stat[1]) : undefined,
    added: stat?.[2] ? Number(stat[2]) : undefined,
    deleted: stat?.[3] ? Number(stat[3]) : undefined,
    range: rangeMatch?.[1] || undefined,
    prNumber: prMatch?.[1] || undefined,
  };

  if (spec.op === "push" || spec.op === "chained") {
    // The command can fail after its push landed: `git push && npm test`.
    if (/^\s*! \[(?:remote )?rejected\]|^error: failed to push/m.test(clean) || (failed && !pushLanded(clean))) {
      return { ...base, kind: "rejected", note: /^\s*! \[rejected\].*\(non-fast-forward\)/m.test(clean) ? "rejected (non-fast-forward)" : "rejected" };
    }
    if (/^Everything up-to-date$/m.test(clean)) return { ...base, kind: "ok", note: "up to date" };
    if (spec.forced || /^\s*\+ [0-9a-f]+\.\.\.[0-9a-f]+/m.test(clean)) {
      return { ...base, kind: "forced", note: "forced update" };
    }
    return { ...base, kind: "ok", note: /^ \* \[new branch\]/m.test(pushReport(clean)) ? "new branch" : "fast-forward" };
  }

  if (spec.op === "branch") {
    // The command can fail after its switch, as after its push.
    const switched = /^(?:Switched to|Already on) /m.test(clean);
    return { ...base, kind: failed && !switched ? "error" : "ok" };
  }

  if (spec.op === "pull" || spec.op === "rebase") {
    if (/^CONFLICT \(|could not apply/m.test(clean)) {
      const fileMatch = /^CONFLICT \([^)]+\): Merge conflict in ([^\s]+)/m.exec(clean);
      return { ...base, kind: "conflict", note: fileMatch ? `${fileMatch[1]} · paused` : "conflict · paused" };
    }
    const landed = commitHead !== null || /^(?:Merge made by|Fast-forward|Already up to date|Successfully rebased|Current branch .* is up to date)/m.test(clean);
    if (failed && !landed) {
      return { ...base, kind: "error", note: spec.op === "pull" ? (spec.isPull ? "pull failed" : "fetch failed") : spec.isMerge ? "merge failed" : "failed" };
    }
    if (spec.op === "rebase") return { ...base, kind: spec.isMerge ? "merge" : "ok", note: spec.isMerge ? "merged" : "rebased" };
    if (/Merge made by/i.test(clean)) return { ...base, kind: "merge", note: "merged" };
    if (/Already up to date/i.test(clean)) return { ...base, kind: "ok", note: "up to date" };
    return { ...base, kind: "ok", note: spec.isPull ? "fast-forward" : "fetched" };
  }

  if (spec.op === "pr") {
    if (failed) return { ...base, kind: "error", note: "failed" };
    if (spec.isDraftPr) return { ...base, kind: "draft", note: "draft" };
    return { ...base, kind: spec.isMerge ? "merge" : "ok", note: spec.isMerge ? "merged" : "open" };
  }

  return base;
}
