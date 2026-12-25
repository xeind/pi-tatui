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
  assert.equal(classifyGitCommand("gh pr view 12"), undefined);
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
    "git merge-base HEAD main",
    "git commit-tree HEAD^{tree}",
    "git branch | cat",
    "git branch --sort=-committerdate | head",
    "git branch --contains 75c2455",
    "git branch --no-contains 75c2455",
    "git branch --merged main",
    "git branch --no-merged=main",
    "git branch --points-at HEAD",
    `rg "git push origin main" docs`,
  ]) assert.equal(classifyGitCommand(command), undefined, command);

  assert.equal(classifyGitCommand("git checkout main")?.branch, "main");
  assert.equal(classifyGitCommand("git checkout -b feat/dots")?.branch, "feat/dots");
  assert.equal(classifyGitCommand("git rebase --continue")?.op, "rebase");
  assert.equal(classifyGitCommand("git commit -n -m x")?.op, "commit");
  assert.equal(classifyGitCommand(`git commit -m "explain --dry-run and --abort"`)?.op, "commit");
  assert.equal(classifyGitCommand("git merge --abort && git push origin main")?.op, "push");
});

test("several git steps are a chained push only when one commits and one pushes", () => {
  const op = (command: string) => classifyGitCommand(command)?.op;
  assert.equal(op("git checkout main && git pull"), "pull");
  assert.equal(op("git fetch origin && git rebase origin/main"), "rebase");
  assert.equal(op("git switch -c feat/ui && git commit -m x"), "commit");
  assert.equal(op("git switch main\ngit pull"), "pull");
  assert.equal(op("git pull --rebase && git push"), "push");
  assert.equal(op("git commit -m x && git push && git fetch"), "chained");
  // A separator in a quoted message starts no step.
  assert.equal(op(`git commit -m "docs: run a; git push later"`), "commit");
  assert.equal(op(`git commit -m "fix: x\n\ngit push later"`), "commit");
});

test("quotes, option values, redirections and pipes are not the branch", () => {
  const branch = (command: string) => classifyGitCommand(command)?.branch;
  assert.equal(branch(`git merge --no-ff -m "Merge the feature" feat/ui`), "feat/ui");
  assert.equal(branch("git merge -X theirs -s ort feat/ui"), "feat/ui");
  assert.equal(branch("git rebase --onto main feat/a feat/b"), "feat/a");
  assert.equal(branch("git rebase --continue 2>&1 | tail -3"), "");
  assert.equal(branch("git push --force-with-lease 2>&1 | tail -3"), "");
  assert.equal(branch("git push origin 'feat/ui' > /tmp/push.log"), "feat/ui");
  assert.equal(branch("git -C ../repo push -o ci.skip origin feat/ui"), "feat/ui");
  assert.equal(classifyGitCommand("git push --force-with-lease=main:75c2455 origin main")?.forced, true);
});

test("words of a commit message do not change the result", () => {
  assert.equal(classifyGitCommand(`git commit -m "docs: explain --amend here"`)?.forced, false);
  assert.equal(classifyGitCommand("git commit -m --amend")?.forced, false);
  assert.equal(classifyGitCommand("git commit --amend -m x")?.forced, true);
  assert.equal(classifyGitCommand(`gh pr create --title "add --draft here"`)?.isDraftPr, false);

  const spec = classifyGitCommand("git commit -m x && git push")!;
  for (const subject of ["docs: non-fast-forward pushes", "docs: failed to push", "docs: (forced update)"]) {
    const out = parseGitOutcome(spec, `[main 75c2455] ${subject}\nTo github.com:x/y.git\n   1413b23..75c2455  main -> main\n`, false, false);
    assert.equal(out.kind, "ok", subject);
    assert.equal(out.note, "fast-forward");
  }
  const refused = parseGitOutcome(spec, "To github.com:x/y.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'x'\n", true, false);
  assert.equal(refused.note, "rejected (non-fast-forward)");
});

test("a push says what moved, and names the branch git names", () => {
  const push = (command: string, output: string) => parseGitOutcome(classifyGitCommand(command)!, output, false, false);
  assert.equal(push("git push origin main", "Everything up-to-date\n").note, "up to date");
  assert.deepEqual([push("git push --force", "Everything up-to-date\n").kind, push("git push --force", "Everything up-to-date\n").note], ["ok", "up to date"]);
  assert.equal(push("git push -u origin feat/ui", "To github.com:x/y.git\n * [new branch]      feat/ui -> feat/ui\n").note, "new branch");
  assert.equal(push("git push", "To github.com:x/y.git\n   1413b23..f79512c  feat/ui -> feat/ui\n").branch, "feat/ui");
  assert.equal(push("git push", " + 1413b23...f79512c feat/ui -> feat/ui (forced update)\n").branch, "feat/ui");
  assert.equal(push("git push", "Everything up-to-date\n").branch, undefined);
});

test("a pull, merge or rebase that fails says why, and only a conflict is a conflict", () => {
  const failed = (command: string, output: string) => {
    const { kind, note } = parseGitOutcome(classifyGitCommand(command)!, output, true, false);
    return [kind, note];
  };
  const conflict = "CONFLICT (content): Merge conflict in a.ts\nAutomatic merge failed; fix conflicts and then commit the result.\n";
  assert.deepEqual(failed("git pull", conflict), ["conflict", "a.ts · paused"]);
  assert.deepEqual(failed("git merge feat/ui", conflict), ["conflict", "a.ts · paused"]);
  assert.deepEqual(failed("git rebase main", "error: could not apply 75c2455... fix: x\n"), ["conflict", "conflict · paused"]);
  assert.deepEqual(failed("git pull", "fatal: couldn't find remote ref nope\n"), ["error", "pull failed"]);
  assert.deepEqual(failed("git fetch", "fatal: unable to access\n"), ["error", "fetch failed"]);
  assert.deepEqual(failed("git rebase nope", "fatal: invalid upstream 'nope'\n"), ["error", "failed"]);
  assert.deepEqual(failed("git merge nope", "merge: nope - not something we can merge\n"), ["error", "merge failed"]);

  // git moved its refs, then a later step of the command failed.
  assert.deepEqual(failed("git pull && npm test", "Updating 1413b23..f79512c\nFast-forward\n a.ts | 4 ++--\nFAIL a.test.ts\n"), ["ok", "fast-forward"]);
  assert.deepEqual(failed("git merge feat/ui && npm test", "Merge made by the 'ort' strategy.\nFAIL a.test.ts\n"), ["merge", "merged"]);
  assert.deepEqual(failed("git rebase main && npm test", "Successfully rebased and updated refs/heads/feat.\nFAIL a.test.ts\n"), ["ok", "rebased"]);
  assert.equal(failed("git switch -c feat/ui && npm test", "Switched to a new branch 'feat/ui'\nFAIL a.test.ts\n")[0], "ok");
  assert.equal(failed("git switch nope", "fatal: invalid reference: nope\n")[0], "error");
});
