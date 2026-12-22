import assert from "node:assert/strict";
import test from "node:test";
import { classifyGitCommand, parseGitOutcome } from "../compact-tool-rows/git-diagram-format.ts";
import { rowWave, waveGlyphs } from "../compact-tool-rows/wave-format.ts";

test("classifyGitCommand maps all seven git operations and skips read-only commands", () => {
  assert.equal(classifyGitCommand("git commit -m 'fix: dot pitch'")?.op, "commit");
  assert.equal(classifyGitCommand("git push origin main")?.op, "push");
  assert.equal(classifyGitCommand("git push --force-with-lease origin feat")?.forced, true);
  assert.equal(classifyGitCommand("git pull origin main")?.op, "pull");
  assert.equal(classifyGitCommand("git fetch origin")?.op, "pull");
  assert.equal(classifyGitCommand("git switch -c feat/dots")?.op, "branch");
  assert.equal(classifyGitCommand("git rebase main")?.op, "rebase");
  assert.equal(classifyGitCommand("git merge feat/ui")?.isMerge, true);
  assert.equal(classifyGitCommand("git commit -m 'x' && git push origin main")?.op, "chained");
  assert.equal(classifyGitCommand("gh pr create --draft")?.op, "pr");
  assert.equal(classifyGitCommand("gh pr create --draft")?.isDraftPr, true);

  assert.equal(classifyGitCommand("git status"), undefined);
  assert.equal(classifyGitCommand("git diff --stat"), undefined);
  assert.equal(classifyGitCommand("git branch -a"), undefined);
  assert.equal(classifyGitCommand("npm run test"), undefined);
});

test("push and pull waves run in opposite directions", () => {
  const push = rowWave("command", "push");
  const pull = rowWave("command", "pull");
  if (!push || !pull) throw new Error("push and pull have their own wave");
  assert.equal(push.shape, pull.shape);
  assert.equal(push.reverse, false);
  assert.equal(pull.reverse, true);

  const forward = waveGlyphs(push.shape, 3, 400, false).map((c) => c.glyph).join("");
  const backward = waveGlyphs(pull.shape, 3, 400, true).map((c) => c.glyph).join("");
  assert.equal(forward.length, 3);
  assert.equal(backward.length, 3);
  assert.notEqual(forward, backward);
});

test("parseGitOutcome extracts commit hash, stats, forced/rejected push, and rebase conflicts", () => {
  const commitSpec = classifyGitCommand("git commit -m 'x'")!;
  const commitOut = parseGitOutcome(
    commitSpec,
    "[main 75c2455] fix: pitch\n 3 files changed, 42 insertions(+), 11 deletions(-)\n",
    false,
    false,
  );
  assert.equal(commitOut.kind, "ok");
  assert.equal(commitOut.branch, "main");
  assert.equal(commitOut.hash, "75c2455");
  assert.equal(commitOut.files, 3);
  assert.equal(commitOut.added, 42);
  assert.equal(commitOut.deleted, 11);

  const pushSpec = classifyGitCommand("git push origin main")!;
  assert.equal(parseGitOutcome(pushSpec, "! [rejected] main -> main (non-fast-forward)", true, false).kind, "rejected");
  assert.equal(parseGitOutcome(pushSpec, "+ 1413b23...f79512c main -> main (forced update)", false, false).kind, "forced");

  const rebaseSpec = classifyGitCommand("git rebase main")!;
  const conflict = parseGitOutcome(rebaseSpec, "CONFLICT (content): Merge conflict in src/auth.ts\n", true, false);
  assert.equal(conflict.kind, "conflict");
  assert.match(conflict.note ?? "", /src\/auth\.ts/);
});

test("a failed command after a push that landed does not make the push rejected", () => {
  const spec = classifyGitCommand("git push origin main && npm test")!;
  const landed = "To github.com:x/y.git\n   1413b23..f79512c  main -> main\nFAIL src/auth.test.ts\n";
  assert.equal(parseGitOutcome(spec, landed, true, false).kind, "ok");
  assert.equal(parseGitOutcome(spec, "To github.com:x/y.git\n * [new branch]      feat -> feat\nFAIL src/auth.test.ts\n", true, false).kind, "ok");
  assert.equal(parseGitOutcome(spec, "Everything up-to-date\nFAIL src/auth.test.ts\n", true, false).kind, "ok");
  assert.equal(parseGitOutcome(spec, "To github.com:x/y.git\n + 1413b23...f79512c main -> main (forced update)\nFAIL src/auth.test.ts\n", true, false).kind, "forced");

  // One ref lands and another does not: the push failed.
  for (const refused of [" ! [rejected]        next -> next (fetch first)", " ! [remote rejected] next -> next (pre-receive hook declined)"]) {
    assert.equal(parseGitOutcome(spec, `To github.com:x/y.git\n   1413b23..f79512c  main -> main\n${refused}\nerror: failed to push some refs\n`, true, false).kind, "rejected");
  }
  // No line from git says that the push landed.
  assert.equal(parseGitOutcome(spec, "fatal: unable to access 'https://github.com/x/y.git/'\n", true, false).kind, "rejected");
  assert.equal(parseGitOutcome(classifyGitCommand("git pull && git push")!, "From github.com:x/y\n   1413b23..f79512c  main       -> origin/main\nCONFLICT (content): Merge conflict in a.ts\n", true, false).kind, "rejected");
});

test("commands that move no commit and make no branch have no diagram", () => {
  for (const command of [
    "git checkout -- src/a.ts",
    "git checkout HEAD~1 -- src/a.ts",
    "git checkout .",
    "git branch -d old",
    "git branch -D old",
    "git branch --delete old",
    "git merge --abort",
    "git rebase --abort",
    "git cherry-pick --quit",
    "git push --dry-run origin main",
    "git push -n origin main",
    "git commit --dry-run",
    "git fetch --dry-run",
  ]) assert.equal(classifyGitCommand(command), undefined, command);

  assert.equal(classifyGitCommand("git checkout main")?.branch, "main");
  assert.equal(classifyGitCommand("git checkout -b feat/dots")?.branch, "feat/dots");
  assert.equal(classifyGitCommand("git rebase --continue")?.op, "rebase");
  assert.equal(classifyGitCommand("git commit -n -m x")?.op, "commit");
  assert.equal(classifyGitCommand(`git commit -m "explain --dry-run and --abort"`)?.op, "commit");
  assert.equal(classifyGitCommand("git merge --abort && git push origin main")?.op, "push");
});
