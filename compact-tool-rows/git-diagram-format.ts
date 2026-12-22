// Pure logic for git operation classification, per-command wave mapping, and git output parsing.
// Drawing lives in git-diagram.ts so every state can be unit-tested without a terminal.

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

const GIT_CHAIN_SEP = /\s*(?:&&|;)\s*/;

/** Whether `git <sub> <rest>` moves no commit and makes no branch: a dry run, an abort, a deleted branch, restored files. */
function leavesHistoryAlone(sub: string, rest: string): boolean {
  // A commit message can name any option.
  const options = rest.replace(/"[^"]*"|'[^']*'/g, "");
  const has = (option: RegExp) => options.split(/\s+/).some((token) => option.test(token));
  if (has(/^--dry-run$/) || (sub === "push" && has(/^-n$/))) return true;
  if (sub === "merge" || sub === "rebase" || sub === "cherry-pick") return has(/^--(?:abort|quit)$/);
  if (sub === "branch") return has(/^(?:-d|-D|--delete)$/);
  return sub === "checkout" && has(/^(?:--|\.)$/);
}

function classifySingle(segment: string): GitCommandSpec | undefined {
  const trimmed = segment.trim();
  const ghPr = /^gh\s+pr\s+(create|merge|edit|ready|view)\b(.*)$/.exec(trimmed);
  if (ghPr) {
    const sub = ghPr[1];
    const rest = ghPr[2] ?? "";
    return {
      op: "pr",
      remote: "origin",
      branch: "",
      forced: false,
      isMerge: sub === "merge",
      isPull: false,
      isDraftPr: /(?:^|\s)--draft(?:\s|$)/.test(rest),
      prAction: sub === "create" ? "create" : sub === "merge" ? "merge" : "other",
    };
  }

  const git = /^git\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*?(commit|push|pull|fetch|switch|checkout|branch|rebase|merge|cherry-pick)\b(.*)$/.exec(trimmed);
  if (!git) return undefined;
  const sub = git[1];
  const rest = (git[2] ?? "").trim();
  const tokens = rest ? rest.split(/\s+/) : [];
  const positional = tokens.filter((t) => !t.startsWith("-"));
  if (leavesHistoryAlone(sub, rest)) return undefined;

  if (sub === "commit") {
    return { op: "commit", remote: "origin", branch: "", forced: /(?:^|\s)--amend(?:\s|$)/.test(rest), isMerge: false, isPull: false, isDraftPr: false, prAction: "other" };
  }
  if (sub === "push") {
    const forced = /(?:^|\s)(?:-f|--force|--force-with-lease)(?:\s|$)/.test(rest);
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
    const isList = sub === "branch" && (positional.length === 0 || /(?:^|\s)(?:-a|--all|-l|--list|-v|--verbose|-r|--remotes)(?:\s|$)/.test(rest));
    if (isList) return undefined;
    const branch = positional[positional.length - 1] ?? "";
    if (!branch) return undefined;
    return { op: "branch", remote: "origin", branch, forced: false, isMerge: false, isPull: false, isDraftPr: false, prAction: "other" };
  }
  if (sub === "rebase" || sub === "merge" || sub === "cherry-pick") {
    const branch = positional[0] ?? "main";
    return { op: "rebase", remote: "origin", branch, forced: false, isMerge: sub === "merge", isPull: false, isDraftPr: false, prAction: "other" };
  }
  return undefined;
}

/** Classify a shell command into a git diagram spec, or undefined if not a git mutation/transfer. */
export function classifyGitCommand(command: string): GitCommandSpec | undefined {
  const parts = command.split(GIT_CHAIN_SEP).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return undefined;
  const specs = parts.map(classifySingle).filter((s): s is GitCommandSpec => s !== undefined);
  if (specs.length === 0) return undefined;
  if (specs.length >= 2) {
    const last = specs[specs.length - 1];
    return { ...last, op: "chained" };
  }
  return specs[0];
}

/**
 * Whether a push reported that its refs moved, or had nothing to move. Its ref lines stand under
 * "To <remote>"; a fetch prints lines like them under "From <remote>".
 */
function pushLanded(output: string): boolean {
  if (/^Everything up-to-date$/m.test(output)) return true;
  const report = /^To \S.*$([^]*)/m.exec(output)?.[1] ?? "";
  return /^ [ +*-] (?:\[[^\]]+\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,})\s/m.test(report);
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
  const prMatch = /(?:pull\/|#)(\d+)/.exec(clean);

  const base: GitOutcome = {
    kind: failed ? "error" : "ok",
    branch: commitHead?.[1] || spec.branch || undefined,
    hash: commitHead?.[2] || undefined,
    files: stat ? Number(stat[1]) : undefined,
    added: stat?.[2] ? Number(stat[2]) : undefined,
    deleted: stat?.[3] ? Number(stat[3]) : undefined,
    range: rangeMatch?.[1] || undefined,
    prNumber: prMatch?.[1] || undefined,
  };

  if (spec.op === "push" || spec.op === "chained") {
    // The command can fail after its push landed: `git push && npm test`.
    if (/!\s+\[(?:remote )?rejected\]|non-fast-forward|failed to push/i.test(clean) || (failed && !pushLanded(clean))) {
      return { ...base, kind: "rejected", note: /non-fast-forward/i.test(clean) ? "rejected (non-fast-forward)" : "rejected" };
    }
    if (spec.forced || /\(forced update\)|\+\s+[0-9a-f]+\.\.\.[0-9a-f]+/i.test(clean)) {
      return { ...base, kind: "forced", note: "forced update" };
    }
    return { ...base, kind: "ok", note: "fast-forward" };
  }

  if (spec.op === "pull") {
    if (failed) return { ...base, kind: "error", note: "fetch failed" };
    if (/Merge made by/i.test(clean)) return { ...base, kind: "merge", note: "merged" };
    if (/Already up to date/i.test(clean)) return { ...base, kind: "ok", note: "up to date" };
    return { ...base, kind: "ok", note: spec.isPull ? "fast-forward" : "fetched" };
  }

  if (spec.op === "rebase") {
    if (failed || /CONFLICT|could not apply/i.test(clean)) {
      const fileMatch = /CONFLICT \([^)]+\): Merge conflict in ([^\s]+)/.exec(clean);
      return { ...base, kind: "conflict", note: fileMatch ? `${fileMatch[1]} · paused` : "conflict · paused" };
    }
    return { ...base, kind: spec.isMerge ? "merge" : "ok", note: spec.isMerge ? "merged" : "rebased" };
  }

  if (spec.op === "pr") {
    if (failed) return { ...base, kind: "error", note: "failed" };
    if (spec.isDraftPr) return { ...base, kind: "draft", note: "draft" };
    return { ...base, kind: spec.isMerge ? "merge" : "ok", note: spec.isMerge ? "merged" : "open" };
  }

  return base;
}
