import assert from "node:assert/strict";
import { test } from "node:test";
import {
  callColumns,
  changedCharacters,
  changedSpan,
  commandLine,
  commandSummary,
  describeCommand,
  fitPath,
  withoutLeadingCd,
  diffCounts,
  durationHeat,
  errorSummary,
  foldMessage,
  formatDuration,
  formatRunningDuration,
  SETTLE_STEPS,
  settleLevel,
  staggerLevel,
  groupCalls,
  groupText,
  outputSpans,
  VERB_COLUMN,
  shimmerLevel,
  waveCells,
  runningGlyph,
  RUNNING_VARIANTS,
  type RunState,
  type TranscriptMessage,
} from "../compact-tool-rows/format.ts";

test("changed characters settle one after another, left to right, and all are at rest by 300 ms", () => {
  // Each starts bright, and none settles before its turn.
  for (const count of [1, 3, 5, 40]) assert.equal(staggerLevel(0, count - 1, count), SETTLE_STEPS);
  assert.equal(staggerLevel(30, 1, 3), SETTLE_STEPS, "a short run waits 30 ms per character");
  assert.ok(staggerLevel(30, 0, 3) < SETTLE_STEPS);
  for (const count of [1, 2, 5, 12, 40, 200]) {
    for (let since = 0; since <= 400; since += 10) {
      for (let order = 1; order < count; order++) assert.ok(staggerLevel(since, order - 1, count) <= staggerLevel(since, order, count), `${count} chars at ${since} ms`);
    }
    for (let order = 0; order < count; order++) assert.equal(staggerLevel(299, order, count), 0, `${count} chars: character ${order} at rest by 300 ms`);
  }
});

test("a shell line is summarized as its programs, pipes kept", () => {
  assert.equal(commandSummary("rg -n 'a|b' src | head -8; git log --oneline"), "rg | head; git");
  assert.equal(commandSummary("cd /x && /usr/bin/rg foo 2>&1 | tail -3"), "cd; rg | tail");
  assert.equal(commandSummary('FOO=1 node -e "a; b" || echo failed'), "node; echo");
  assert.equal(commandSummary("(git status)\nls -la &"), "git; ls");
  assert.equal(commandSummary(""), "");
});

test("each tool gets its summary and location columns", () => {
  const cwd = "/Users/me/repo";
  const home = "/Users/me";
  assert.deepEqual(callColumns("read", { path: "/Users/me/repo/src/a.ts", offset: 10, limit: 5 }, cwd, home), {
    summary: "src/a.ts:10-14",
    location: "",
  });
  assert.deepEqual(callColumns("grep", { pattern: "auth", path: "/Users/me/other" }, cwd, home), {
    summary: "auth",
    location: "~/other",
  });
  assert.deepEqual(callColumns("lsp_hover", { path: "src/a.ts", symbol: "login" }, cwd, home), {
    summary: "login",
    location: "src/a.ts",
  });
});

const assistant = (...content: object[]): TranscriptMessage => ({ role: "assistant", content });
const call = (id: string, name = "bash") => ({ type: "toolCall", id, name, arguments: {} });

function runsOf(messages: TranscriptMessage[]): Map<string, string> {
  const runs = new Map<string, string>();
  let state: RunState = { leader: undefined };
  for (const message of messages) state = foldMessage(state, message, runs);
  return runs;
}

test("tool calls with nothing visible between them form one run", () => {
  const runs = runsOf([
    assistant({ type: "text", text: "Looking." }, call("a"), call("b")),
    { role: "toolResult" },
    { role: "toolResult" },
    assistant({ type: "thinking", thinking: "  " }, call("c")),
  ]);
  assert.deepEqual([...runs], [["a", "a"], ["b", "a"], ["c", "a"]]);
});

test("a plan update does not split a run", () => {
  const runs = runsOf([assistant(call("a"), call("p", "update_plan"), call("b"))]);
  assert.deepEqual([...runs], [["a", "a"], ["b", "a"]]);
});

test("text, thinking, a user message or another tool's row starts a new run", () => {
  const runs = runsOf([
    assistant(call("a")),
    assistant({ type: "thinking", thinking: "hmm" }, call("b")),
    { role: "user", content: "go on" },
    assistant(call("c"), call("x", "subagents"), call("d")),
  ]);
  assert.deepEqual([...runs], [["a", "a"], ["b", "b"], ["c", "c"], ["d", "d"]]);
});

test("a failed call says why in one line", () => {
  assert.equal(errorSummary("bash", "(no output)\n\nCommand exited with code 1"), "exit 1");
  assert.equal(errorSummary("bash", "rg: src: No such file\n\nCommand exited with code 2"), "exit 2 · rg: src: No such file");
  assert.equal(errorSummary("read", "\nENOENT: no such file\nmore"), "ENOENT: no such file");
  assert.equal(errorSummary("bash", "npm: child exited with code 1\n\nCommand exited with code 2"), "exit 2 · npm: child exited with code 1");
  assert.equal(errorSummary("bash", "Command timed out after 5 seconds. The shell exited with code 0 after 1 seconds, but background processes it started kept writing output until the timeout.").slice(0, 33), "Command timed out after 5 seconds");
});

test("a failed call names its most telling line, not its first", () => {
  const cases: [string, string, string][] = [
    // HTTP and network errors win over everything else.
    ["bash", "fetching\nError: request failed\nHTTP/1.1 503 Service Unavailable\nCommand exited with code 1", "exit 1 · HTTP/1.1 503 Service Unavailable"],
    ["bash", "  % Total    % Received\n  0     0    0     0 --:--:--\ncurl: (22) The requested URL returned error: 404\nCommand exited with code 22", "exit 22 · curl: (22) The requested URL returned error: 404"],
    ["web_fetch", "connect failed\nError: connect ECONNREFUSED 127.0.0.1:3000", "Error: connect ECONNREFUSED 127.0.0.1:3000"],
    // Browser errors come next.
    ["bash", "Running 3 tests\nError: page.goto: net::ERR_NAME_NOT_RESOLVED at https://x.test\nCommand exited with code 1", "exit 1 · Error: page.goto: net::ERR_NAME_NOT_RESOLVED at https://x.test"],
    ["bash", "1 failed\nTimeoutError: locator.click: Timeout 30000ms exceeded.\nCommand exited with code 1", "exit 1 · TimeoutError: locator.click: Timeout 30000ms exceeded."],
    // A traceback ends with its exception, so the last exception line wins.
    ["bash", 'Traceback (most recent call last):\n  File "a.py", line 3, in <module>\nKeyError: \'x\'\nCommand exited with code 1', "exit 1 · KeyError: 'x'"],
    ["bash", "> tsc\nsrc/a.ts(3,5): error TS2322: Type 'string' is not assignable\nCommand exited with code 2", "exit 2 · src/a.ts(3,5): error TS2322: Type 'string' is not assignable"],
    ["bash", "warming up\nfatal: not a git repository\nCommand exited with code 128", "exit 128 · fatal: not a git repository"],
    // Shell errors.
    ["bash", "running\nzsh: command not found: rgx\nCommand exited with code 127", "exit 127 · zsh: command not found: rgx"],
    ["bash", "starting\n./run.sh: Permission denied\nCommand exited with code 126", "exit 126 · ./run.sh: Permission denied"],
    // With no telling line, the first line that is not boilerplate.
    ["bash", "npm notice New version\nsomething went sideways\nCommand exited with code 1", "exit 1 · something went sideways"],
    ["bash", "(no output)\n\nCommand exited with code 1", "exit 1"],
    ["read", "", ""],
  ];
  for (const [tool, output, expected] of cases) assert.equal(errorSummary(tool, output), expected, output);
});

test("neighbouring calls of one kind form a group", () => {
  const calls = ["bash", "bash", "read", "ls", "grep", "lsp_hover", "bash", "edit", "write", "web_explore"];
  const named = calls.map((toolName, index) => ({ id: String(index), toolName }));
  assert.deepEqual(groupCalls(named).slice(0, 3).map((group) => `${group.kind}:${group.ids.join("")}`), ["command:0", "command:1", "file:23"], "commands keep one row each");
  const groups = groupCalls(named, true);
  assert.deepEqual(groups.map((group) => `${group.kind}:${group.ids.join("")}`), [
    "command:01",
    "file:23",
    "search:45",
    "command:6",
    "edit:78",
    "web:9",
  ]);
});

test("a group reads as a verb and what it covered", () => {
  // The word has no tense: it is the same while the call runs and after it ends.
  assert.deepEqual(groupText("command", ["ls -la"]), { verb: "run", rest: "ls -la" });
  assert.deepEqual(groupText("command", ["a", "b", "git log"]), { verb: "run", rest: "3 commands · git log" });
  assert.deepEqual(groupText("file", ["CLAUDE.md"]), { verb: "read", rest: "CLAUDE.md" });
  assert.deepEqual(groupText("file", ["a.ts", "b.ts", "a.ts"]), { verb: "read", rest: "2 files · a.ts, b.ts" });
  assert.deepEqual(groupText("file", ["a.ts", ""]), { verb: "read", rest: "2 files · a.ts" });
  assert.deepEqual(groupText("file", [""]), { verb: "read", rest: "" });
  assert.deepEqual(groupText("file", ["a.ts:1-30"]), { verb: "read", rest: "a.ts:1-30" });
  assert.deepEqual(groupText("file", ["a.ts:1-30", "a.ts:150-184"]), { verb: "read", rest: "a.ts" });
  assert.deepEqual(groupText("file", ["a.ts:1-30", "b.ts", "a.ts:40"]), { verb: "read", rest: "2 files · a.ts, b.ts" });
  assert.deepEqual(groupText("edit", ["auth.ts"]), { verb: "edit", rest: "auth.ts" });
  assert.deepEqual(groupText("search", ["TODO", "FIXME"]), { verb: "find", rest: "2 searches · FIXME" });
  assert.deepEqual(groupText("web", ["pi extensions"]), { verb: "fetch", rest: "pi extensions" });
  assert.equal(commandLine("  ls -la \\\n    /tmp\n"), "ls -la \\ /tmp");
});

test("a command reads as what it does: a verb and the one thing that names it", () => {
  const read = (command: string) => {
    const view = describeCommand(command);
    return `${view.verb} | ${view.text}${view.shell ? " | shell" : ""}`;
  };
  const cases: [string, string][] = [
    [`git commit -m "pi-display: colour bold text in replies" -m "Pi themes have no token"`, "commit | pi-display: colour bold text in replies"],
    [`git add pi/a/index.ts && git commit -m "pi-d: hold views still"`, "commit | pi-d: hold views still"],
    [`cd ~/.dotfiles && git add .pi/x.json && git commit -m "pi: regenerate theme" 2>&1 | tail -3`, "commit | pi: regenerate theme"],
    [`git add pi/a/emphasis-format.ts pi/a/thinking-line.ts`, "stage | 2 files"],
    [`git add lua/nightingale/extra/pi.lua`, "stage | pi.lua"],
    [`git add -A`, "stage | all changes"],
    [`git apply --cached /tmp/index-flicker.patch && git add pi/a/check.ts`, "stage | index-flicker.patch · check.ts"],
    [`git push`, "push | origin"],
    [`git push -u origin admin-request-database`, "push | origin admin-request-database"],
    [`git add a.ts && git commit -m "fix: x" && git push`, "push | fix: x → origin"],
    [`git status --short; git log --oneline -4`, "check | git status · log"],
    [`git fetch -q origin && git switch -q -c admin-worker origin/main`, "branch | admin-worker"],
    [`git pull --rebase`, "pull | origin"],
    [`sed -n 150,180p subagent-tree.ts; rg -n 'currentAction|truncateToWidth' subagent-tree.ts`, "read | subagent-tree.ts 150-180 · find currentAction|truncateToWidth"],
    [`cat README.md`, "read | README.md"],
    [`rg -n "TODO" src`, "find | TODO"],
    [`node --test pi/packages/pi-tatui/tests/live-format.test.ts`, "test | live-format.test.ts"],
    [`npm test`, "test | npm test"],
    [`gtimeout 90 node --import ./register.mjs simulate_tree_sessions.ts 2>&1 | grep -E 'ok'`, "run | simulate_tree_sessions.ts"],
    [`python3 -I label_icon_samples.py`, "run | label_icon_samples.py"],
    [`sleep 30 && gh pr checks 412 --watch`, "run | gh pr checks"],
    [`date '+%T'; cd ~/.agents && git log -1`, "check | git log · date"],
    [`ls -la`, "list | ."],
    [`git diff pi/packages/pi-tatui/compact-tool-rows/index.ts`, "check | git diff index.ts"],
    [`git status --short && echo --- && git diff --stat`, "check | git status · diff"],
    [`./.agents/verify.sh 2>&1 | tail -25`, "run | verify.sh"],
    [`rex session rename pi-display-flicker`, "run | rex session rename"],
  ];
  for (const [command, expected] of cases) assert.equal(read(command), expected, command);
  // Each part that names something carries its role, so the row can colour it from the theme.
  const marked = (command: string) => {
    const view = describeCommand(command);
    let out = "";
    let at = 0;
    for (const span of view.spans) out += `${view.text.slice(at, span.from)}[${span.role}:${view.text.slice(span.from, span.to)}]`, (at = span.to);
    return out + view.text.slice(at);
  };
  assert.equal(marked(`git add a.ts && git commit -m "fix: x" && git push`), "[message:fix: x] → [ref:origin]");
  assert.equal(marked(`git push -u origin main`), "[ref:origin] [ref:main]");
  assert.equal(marked(`sed -n 1,9p a/b.ts; rg -n TODO src`), "[file:b.ts] 1-9 · find [pattern:TODO]");
  assert.equal(marked(`git diff x/index.ts`), "[command:git] diff [file:index.ts]");
  assert.equal(marked(`git status --short && echo --- && git diff --stat`), "[command:git] status · diff", "git is the command, as zsh colours it; the subcommand is an argument");
  // A shell line is marked the way zsh-syntax-highlighting reads it: commands, flags, strings, separators, redirections.
  assert.equal(marked(`echo -n lab`), "[command:echo] [flag:-n] lab");
  assert.equal(marked(`sleep 30 && echo pr checks 412`), "[command:sleep] 30 [operator:&&] [command:echo] pr checks 412");
  assert.equal(marked(`echo '+%T'; sleep -1 2>&1 | head`), "[command:echo] [string:'+%T'][operator:;] [command:sleep] [flag:-1] [redirect:2>&1] [operator:|] [command:head]");
  assert.equal(marked(`FOO=1 echo "all targets"`), "FOO=1 [command:echo] [string:\"all targets\"]");
  assert.equal(VERB_COLUMN, 6, "commit and branch fit the verb column");
});

test("a line with steps nothing names still names what it can", () => {
  const read = (command: string) => {
    const view = describeCommand(command);
    return `${view.verb} | ${view.text}${view.shell ? " | shell" : ""}`;
  };
  // Real lines from pi sessions, 2026-12-02 to 12-05; before, each showed as raw shell.
  const cases: [string, string][] = [
    // An unknown step is its program and up to two subcommands; known steps keep their names.
    [`rex session rename pi-display-breathing-waves`, "run | rex session rename"],
    [`rex session rename pi-display-wrap-bug; cd pi/packages/pi-tatui && git status --short . | head -40; git log --oneline -5`, "check | git status · log · rex session rename"],
    [`gtimeout 30 agy models 2>&1 | head -30`, "run | agy models"],
    [`git -C /Users/demo/.agents/pi/animation-demos ls-files --full-name | rg -i changelog`, "run | git ls-files"],
    // Leading VAR=$(…) assignments go, as cd does.
    [`B=$(cat /tmp/breathing-pane); rex capture -b $B --trim 2>&1 | grep -v '^\\s*$' | tail -2`, "run | rex capture"],
    [`D=~/.pi/agent/npm/node_modules/pi-durable-subagents/dist/ui; sed -n 55,92p $D/cards.js`, "read | cards.js 55-92"],
    // Noise steps go, as echo does: sleep, mkdir -p, rm of a temporary file, a cd in the middle.
    [`sleep 2; rex --help 2>&1 | grep -iE "read|capture|output|screen" | head`, "run | rex"],
    [`cd ~/.agents && git push 2>&1 | tail -2; git status -sb | head -1; git status --short; rm -rf /tmp/commit-split`, "push | origin"],
    [`mkdir -p ~/Documents/archive/rex && ls -A ~/Documents/archive/rex`, "list | rex"],
    // A loop is named by its body.
    [`cd ~/.agents/pi/packages/pi-tatui/tests/harness && for w in 100 79 50; do PRINT_WIDTH=$w gtimeout 60 node --import ./register.mjs check_row_widths.ts sweep 2>&1 | grep -E "^--- running" | head -2; done`, "run | loop · check_row_widths.ts"],
    [`for i in $(seq 1 12); do echo "compiled $i modules"; sleep 0.4; done`, `run | for i in $(seq 1 12); do echo "compiled $i modules"; sleep 0.4; done | shell`],
    // New verbs.
    [`cd /Users/demo/.agents/pi/packages/pi-tatui/tests/harness && ls; head -30 check_row_widths.ts`, "list | . · read check_row_widths.ts"],
    [`wc -l ~/.agents/skills/ui-craft/references/motion.md ~/.agents/skills/ui-craft/references/motion-review.md`, "read | 2 files"],
    [`cat ~/.config/app/CLAUDE.md; wc -l ~/.config/app/*.lua; rg -n -i "copy|mode\\(" ~/.config/app/*.lua`, "read | CLAUDE.md · app/*.lua · find copy|mode\\("],
    [`jq -r '.packages[]' ~/.pi/agent/settings.json; ls ~/.agents/pi-extensions; rg -l '▌' ~/.agents/pi-extensions --glob '!node_modules' | head`, "read | settings.json · list pi-extensions · find ▌"],
    [`cd ~/.agents/skills/ui-craft/references && sed -n '7,122p;144,150p;186,190p;228,251p' motion.md`, "read | motion.md"],
    [`command find ~ -maxdepth 4 -type d -iname '*dashboard*' -not -path '*/Library/*' -not -path '*/node_modules/*' 2>/dev/null`, "find | *dashboard*"],
    [`curl -sL https://antigravity.google/docs/faq | rg -o -i ".{0,300}third-party UI.{0,300}" | head -3`, "fetch | antigravity.google/docs/faq"],
    [`gh api repos/vercel-labs/tui/contents/packages/tui/src/cells/cells.ts --jq .content | base64 -d | sed -n 1,32p`, "fetch | vercel-labs/tui/contents/packages/tui/src/cells/cells.ts"],
    [`ps -o pid,etime,command -p 76167 | cut -c1-200`, "check | ps"],
    [`kill 24099 24101 2>/dev/null; sleep 3; lsof -iTCP:5173 -sTCP:LISTEN -n -P | tail -1; ps -p 24099,24101 -o pid= | wc -l`, "stop | 2 processes · lsof"],
    [`cd /Users/demo/dev/sample-app-in-rust/rust && cargo build 2>&1 | rg "^(error|warning)" -A12 | head -80`, "build | cargo build"],
    [`python3 -I -c 'import sys; print(sys.version)'`, "run | inline python"],
    [`cd /Users/demo/dev/sample-repo && rm scripts/probe_keys_case.sh && sh .agents/verify.sh 2>&1 | tail -1 && git status --short && git diff`, "delete | probe_keys_case.sh"],
    // A step the line runs twice is named once.
    [`cd /Users/demo/dev/sample-repo && sh .agents/verify.sh 2>&1 | tail -1; rex config check >/dev/null; git status --short; git status --short`, "run | verify.sh · check git status · rex config check"],
    // A line where every step is noise stays a shell line: there is nothing to name.
    [`sleep 3 && echo done`, "run | sleep 3 && echo done | shell"],
  ];
  assert.deepEqual(cases.map(([command]) => read(command)), cases.map(([, expected]) => expected));
  assert.equal(VERB_COLUMN, 6, "the new verbs fit the verb column");
});

test("a line break outside quotes separates commands as ; does", () => {
  const read = (command: string) => {
    const view = describeCommand(command);
    return `${view.verb} | ${view.text}${view.shell ? " | shell" : ""}`;
  };
  const cases: [string, string][] = [
    ["git status\nrm -rf src", "delete | src"],
    ["npm test\nnpm run build", "test | npm test"],
    ["git status\n\ngit diff --stat\n", "check | git status · diff"],
    ["cd /x\nnpm test", "test | npm test"],
    ["cd /x\n[ -f y ]", "run | [ -f y ] | shell"],
    // Quoted line breaks stay in their argument, and the row stays one line.
    [`git commit -m "fix: a\n\nrm -rf src; git push"`, "commit | fix: a"],
    [`rg "a\n  b" src\nls lib`, "find | a b · list lib"],
    [`python3 -c 'import os\nos.remove("a")'\ngit status`, "run | inline python · check git status"],
    // A backslash or a pipe at the end of a line continues it.
    ["ls -la \\\n  /tmp", "list | tmp"],
    ["rm -rf \\\n  src/a.ts \\\n  src/b.ts\ngit push", "push | origin"],
    ["cat a.ts |\n  head -5", "read | a.ts"],
    ["echo don\\'t\nrm src/a.ts", "delete | a.ts"],
    // A heredoc's body is input: none of its lines is a command, and none of its quotes opens a string.
    ["python3 - <<'EOF'\nrm -rf src\nit's; git push\nEOF\ngit status", "check | git status · python3"],
    ["sqlite3 a.db <<-SQL && npm test\n\tdrop table a;\n\tSQL\nls src", "test | npm test · sqlite3"],
    [`git commit -m "$(cat <<'EOF'\nfix: a "b\n(c" don't; rm x\nEOF\n)"\ngit push`, `push | fix: a "b → origin`],
    ["sqlite3 a.db <<<a\nls src\na", "list | src · sqlite3 · a"],
    // A comment runs to the end of its line.
    ["# don't; rm x\ngit status # don't\nrm -rf src", "delete | src"],
    // Shell words that open or close a block are not programs.
    ["for f in a b; do\n  rm src/a.ts\ndone", "delete | loop · a.ts"],
    ["if grep -q x a\nthen\n  rm src/a.ts\nelse\n  ls src\nfi", "delete | a.ts · if grep"],
  ];
  assert.deepEqual(cases.map(([command]) => read(command)), cases.map(([, expected]) => expected));
  // A row is drawn on every frame, also while the model still writes a heredoc's body.
  const unended = `cat > a.cc <<'EOF'\n${"cout << x << 1;\n".repeat(4_000)}`;
  const before = process.cpuUsage();
  describeCommand(unended);
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 300_000, `a heredoc without its end line is read in one pass, not in ${user + system} µs`);
  assert.equal(read("sqlite3 a.db <<'EOF'\ngit push\nrm -rf src"), "run | sqlite3", "a body still being written holds no commands");
  assert.equal(read("echo $((1 << b))\nrm src/a.ts"), "delete | a.ts", "a shift is no heredoc");
});

test("a step names what it does, not what its options and operands look like", () => {
  const read = (command: string) => {
    const view = describeCommand(command);
    return `${view.verb} | ${view.text}${view.shell ? " | shell" : ""}`;
  };
  const cases: [string, string][] = [
    // A cat that writes a file is no read.
    ["cat > src/new.ts <<'EOF'\nexport const a = 1;\nEOF", "run | cat > new.ts"],
    ["cat <<EOF >>notes.md\na; b\nEOF\nnpm test", "test | npm test · cat > notes.md"],
    ["cat a.ts b.ts > all.ts", "run | cat > all.ts"],
    ["cat a.ts 2>/dev/null", "read | a.ts"],
    ["cat a.ts >/dev/null", "read | a.ts"],
    // git checkout of a file throws its changes away; it switches no branch.
    ["git checkout -- src/auth.ts", "run | git checkout auth.ts"],
    ["git checkout HEAD~1 -- src/auth.ts lib", "run | git checkout 2 files"],
    ["git checkout src/auth.ts", "run | git checkout auth.ts"],
    ["git checkout .", "run | git checkout ."],
    ["git checkout release/1.2", "branch | release/1.2"],
    ["git checkout -b fix/a.b", "branch | fix/a.b"],
    // A commit message in a heredoc is named by its subject.
    [`git commit -m "$(cat <<'EOF'\nfix: say "hi there" (a)\n\nIt's; rm x\nEOF\n)"`, `commit | fix: say "hi there" (a)`],
    [`git add -A && git commit -m "$(cat <<EOF\n\nfix: a\nEOF\n)" && git push`, "push | fix: a → origin"],
    // A remote branch or a range is no path.
    ["git diff origin/main", "check | git diff"],
    ["git log main..HEAD", "check | git log"],
    ["git log v1.0..v2.x", "check | git log"],
    ["git diff origin/main -- src", "check | git diff src"],
    ["git show HEAD:src/a.ts", "check | git show a.ts"],
    // One letter takes a value in one program and none in another: neither hides the file.
    ["cat -n src/auth.ts", "read | auth.ts"],
    ["tail -f build.log", "read | build.log"],
    ["wc -c out.bin", "read | out.bin"],
    ["head -c 20 a.bin", "read | a.bin"],
    ["stat -f %z a.txt", "read | a.txt"],
    ["ls -d src", "list | src"],
    ["du -d 1 src", "list | src"],
  ];
  assert.deepEqual(cases.map(([command]) => read(command)), cases.map(([, expected]) => expected));
});

test("a path too long for its row keeps its file name: the folders go first", () => {
  const cells = (text: string) => [...text].length;
  const path = "lab/animation-demos/README.md";
  assert.equal(fitPath(path, 40, cells), path, "a path that fits stays whole");
  assert.equal(fitPath(path, 27, cells), "…/animation-demos/README.md");
  assert.equal(fitPath(path, 20, cells), "…/README.md");
  assert.equal(fitPath(path, 10, cells), "README.md", "the name alone, when …/ does not fit beside it");
  assert.equal(fitPath(path, 8, cells), "README.…", "too narrow for the name: the name is cut at its end");
  assert.equal(fitPath("src/auth.ts:10-40", 13, cells), "auth.ts:10-40", "a range stays with its file");
});

test("a leading cd is left off the shown command; the command it runs stays", () => {
  assert.equal(withoutLeadingCd("cd /Users/demo/.agents/pi/packages/pi-tatui && sleep 6 && ls"), "sleep 6 && ls");
  assert.equal(withoutLeadingCd("cd ~/dev; git status"), "git status");
  assert.equal(withoutLeadingCd("cd 'My Docs' && cd sub && make"), "make", "every leading cd goes");
  assert.equal(withoutLeadingCd("cd /tmp"), "cd /tmp", "a cd alone is the whole command");
  assert.equal(withoutLeadingCd("git status && cd /tmp"), "git status && cd /tmp", "only a leading cd");
  assert.equal(withoutLeadingCd("cdk deploy"), "cdk deploy");
  assert.equal(callColumns("bash", { command: "cd /x && /usr/bin/rg foo 2>&1 | tail -3" }, "/", "/home").summary, "rg | tail");
});

test("program output is coloured by what a line means", () => {
  const kinds = (line: string) => outputSpans(line).map((span) => `${span.kind}:${span.text}`);
  assert.deepEqual(kinds("  FAIL ruff (0.0s, exit 1): ruff check hello.py"), ["error:  FAIL ruff (0.0s, exit 1): ruff check hello.py"]);
  assert.deepEqual(kinds(" --> hello.py:1:8"), ["plain: --> ", "location:hello.py:1:8"]);
  assert.deepEqual(kinds("src/auth.ts:12: error: bad token"), ["location:src/auth.ts:12", "error:: error: bad token"]);
  assert.deepEqual(kinds("42 tests passed"), ["success:42 tests passed"]);
  assert.deepEqual(kinds("warning: unused import"), ["warning:warning: unused import"]);
  assert.deepEqual(kinds("Command exited with code 1"), ["error:Command exited with code 1"]);
  assert.deepEqual(kinds("0 errors, took 10:30"), ["plain:0 errors, took 10:30"]);
  assert.deepEqual(kinds(""), []);
  // A literal \n before a name is an escape, not part of the path.
  assert.deepEqual(kinds("printf 'x\\nhello.py:2:5'"), ["plain:printf 'x\\nhello.py:2:5'"]);
});

test("a duration gets hotter on a logarithmic scale between its limits", () => {
  const heat = (ms: number | undefined) => durationHeat(ms, 2_000, 30_000, 120_000);
  assert.equal(heat(undefined), 0);
  assert.equal(heat(12), 0);
  assert.equal(heat(2_000), 0);
  assert.equal(heat(30_000), 0.5);
  assert.equal(heat(120_000), 1);
  assert.equal(heat(900_000), 1);
  assert.ok(heat(8_000) > 0.2 && heat(8_000) < 0.3, "8s is about a quarter of the way");
  assert.ok(heat(60_000) > 0.7 && heat(60_000) < 0.8);
});

test("the shimmer crosses the text, then rests", () => {
  const levels = (ms: number) => Array.from({ length: 10 }, (_, index) => shimmerLevel(index, 10, ms)).join("");
  assert.equal(levels(0), "0000000000");
  assert.equal(levels(88), "4321000000");
  assert.equal(levels(198), "0012343210");
  assert.equal(levels(396 + 100), "0000000000", "resting after the pass");
  assert.equal(levels(396 + 300), levels(0), "the next pass starts");
});

test("the running wave has one dot in each column of every cell, and it repeats", () => {
  const text = (ms: number) => waveCells(ms, 3).map((cell) => cell.glyph).join("");
  const frames = Array.from({ length: 12 }, (_, index) => text(index * 100));
  for (const { glyph: frame, crest } of frames.flatMap((_, index) => waveCells(index * 100, 3))) {
    assert.ok(crest >= 0 && crest <= 1);
    const bits = (frame.codePointAt(0) ?? 0) - 0x2800;
    assert.equal([0x01, 0x02, 0x04, 0x40].filter((bit) => bits & bit).length, 1, `left column of ${frame}`);
    assert.equal([0x08, 0x10, 0x20, 0x80].filter((bit) => bits & bit).length, 1, `right column of ${frame}`);
  }
  assert.ok(new Set(frames).size >= 6, "the wave moves");
  assert.equal(text(1_250), text(50));
  assert.equal(waveCells(0, 1).length, 1);
});

test("rows that run side by side each get their own one-cell motion", () => {
  const frames = (variant: number) => Array.from({ length: 24 }, (_, index) => runningGlyph(index * 50, variant));
  const seen = new Set<string>();
  for (let variant = 0; variant < RUNNING_VARIANTS; variant++) {
    const cells = frames(variant);
    for (const cell of cells) {
      const code = cell.codePointAt(0) ?? 0;
      assert.ok([...cell].length === 1 && code > 0x2800 && code <= 0x28ff, `variant ${variant} draws one braille cell that is never blank`);
    }
    assert.ok(new Set(cells).size >= 4, `variant ${variant} moves`);
    assert.equal(runningGlyph(1_250, variant), runningGlyph(50, variant), "it repeats");
    seen.add(cells.join(""));
  }
  assert.equal(seen.size, RUNNING_VARIANTS, "no two variants move alike");
  assert.deepEqual(frames(RUNNING_VARIANTS), frames(0), "a seventh row starts the set again");
});

test("only the characters that changed are marked, and all of them when nothing was shown before", () => {
  const mark = (before: string | undefined, after: string) => changedCharacters(before, after).map((changed) => (changed ? "^" : ".")).join("");
  assert.equal(mark("Running   npm test", "Ran       npm test"), ".^.^^^^...........", "a character both texts hold at one place is not marked");
  assert.equal(mark("12 tools", "13 tools"), ".^......");
  assert.equal(mark("Ran", "Ran 2"), "...^^", "characters past the old text count as changed");
  assert.equal(mark(undefined, "Ran"), "^^^");
});

test("a running row's changed text lights only what is new between the parts both texts keep", () => {
  // Which characters light: "first+count", or "none".
  const lit = (before: string | undefined, after: string) => {
    const marks = changedSpan(before, after);
    const first = marks.indexOf(true);
    return first < 0 ? "none" : `${first}+${marks.filter(Boolean).length}`;
  };
  assert.equal(lit("run    2 commands · a.ts", "run    3 commands · a.ts"), "7+1", "the count");
  assert.equal(lit("run    9 commands · a.ts", "run    10 commands · a.ts"), "7+2", "a longer count does not light what follows it");
  assert.equal(lit("read   a.ts", "read   b.ts"), "7+1");
  assert.equal(lit("run    2 commands · a.ts", "run    3 commands · b.md"), "7+17", "the whole stretch between the first and the last change lights");
  assert.equal(lit("run    ls", "run    ls"), "none", "the same text lights nothing");
  assert.equal(lit(undefined, "run"), "none", "a row seen for the first time appears; it does not light");
  assert.equal(lit("run    3 commands · a.ts", "run    3 commands"), "none", "text that only went away lights nothing");
  assert.equal(lit("run    2 commands · 日本", "run    2 commands · 日本語"), "22+1", "by character, not by cell");
  assert.equal(lit("run    ls -la some/very/long/pa…", "run    2 commands · some/very/long/pa…"), "7+12", "a cut text keeps its ellipsis still");
});

test("changed text is brightest at the change and back to rest when the settle ends", () => {
  assert.equal(settleLevel(0, 600), SETTLE_STEPS);
  assert.equal(settleLevel(-5, 600), SETTLE_STEPS);
  assert.equal(settleLevel(600, 600), 0);
  assert.equal(settleLevel(5_000, 600), 0);
  const levels = [0, 100, 200, 300, 400, 500, 600].map((ms) => settleLevel(ms, 600));
  assert.deepEqual(levels, [...levels].sort((a, b) => b - a), "it never brightens again");
  assert.ok(settleLevel(300, 600) <= SETTLE_STEPS / 4, "most of the brightness is gone by halfway");
});

test("durations and diff stats read at a glance", () => {
  assert.equal(formatDuration(undefined), "");
  assert.equal(formatDuration(21), "21ms");
  assert.equal(formatDuration(1520), "1.5s");
  assert.deepEqual([9_949, 9_950, 9_999, 10_000].map(formatDuration), ["9.9s", "10s", "10s", "10s"]);
  assert.equal(formatDuration(12_400), "12s");
  assert.equal(formatDuration(185_000), "3m 05s");
  assert.equal(formatRunningDuration(undefined), "");
  assert.equal(formatRunningDuration(999), "", "a call under one second shows no timer while it runs");
  assert.equal(formatRunningDuration(1000), "1.0s");
  assert.equal(formatRunningDuration(12_400), "12s");
  assert.deepEqual(diffCounts("--- a\n+++ b\n-old\n+new\n+more"), { added: 2, removed: 1 });
});
