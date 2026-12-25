import assert from "node:assert/strict";
import { test } from "node:test";
import { shellTokens, type ShellPart } from "../compact-tool-rows/shell-format.ts";

/** Neighbouring tokens of one part are merged, spaces included; plain text is split back into words here. */
const words = (code: string) =>
  shellTokens(code).flatMap((token) =>
    token.part === "text" ? token.text.split(/\s+/).filter(Boolean).map((text) => ({ text, part: token.part })) : [{ text: token.text.trim(), part: token.part }],
  );
/** The tokens as "part:text", for readable expectations. */
const parts = (code: string) => words(code).map((token) => `${token.part}:${token.text}`);
const partOf = (code: string, text: string): ShellPart | undefined => words(code).find((token) => token.text === text)?.part;

test("the tokens join back to exactly the code", () => {
  const code = `sudo cp ~/a.apparmor /etc/apparmor.d/x &&\nsudo apparmor_parser -r "/etc/x" # reload\n`;
  assert.equal(shellTokens(code).map((token) => token.text).join(""), code);
});

test("each command word is a command, including the one sudo runs", () => {
  assert.deepEqual(parts("sudo cp ~/a /etc/b && sudo apparmor_parser -r /etc/b"), [
    "command:sudo", "command:cp", "text:~/a", "text:/etc/b", "operator:&&", "command:sudo", "command:apparmor_parser", "option:-r", "text:/etc/b",
  ]);
});

test("options, strings, variables and pipes", () => {
  const code = `ssh -t cordovan 'sudo ufw status | grep -E "8443"' | tee $HOME/log 2>&1`;
  assert.deepEqual(parts(code), [
    "command:ssh", "option:-t", "text:cordovan", `string:'sudo ufw status | grep -E "8443"'`, "operator:|", "command:tee", "variable:$HOME", "text:/log", "operator:2>&1",
  ]);
});

test("keywords, assignments, comments and command substitution", () => {
  assert.equal(partOf("if [ -f x ]; then echo hi; fi", "if"), "keyword");
  assert.equal(partOf("if [ -f x ]; then echo hi; fi", "echo"), "command");
  assert.equal(partOf("FOO=1 make build", "FOO="), "variable");
  assert.equal(partOf("FOO=1 make build", "make"), "command");
  assert.equal(partOf("ls # list files", "# list files"), "comment");
  assert.equal(partOf("echo a#b", "a#b"), "text", "a # inside a word starts no comment");
  assert.equal(partOf("echo $(date +%s)", "date"), "command");
  assert.equal(partOf("for f in *.ts; do wc -l $f; done", "f"), "text", "the loop variable is no command");
  assert.equal(partOf("cat <<EOF", "EOF"), "text", "a redirection target is no command");
});

test("a continued line keeps its command; a new line starts one", () => {
  assert.deepEqual(parts("docker run \\\n  --rm image\nls"), ["command:docker", "text:run", "text:\\", "option:--rm", "text:image", "command:ls"]);
});

test("what follows a closed substitution or subshell is an argument again", () => {
  assert.deepEqual(parts("echo $(date) now `id -u` end"), ["command:echo", "operator:$(", "command:date", "operator:)", "text:now", "operator:`", "command:id", "option:-u", "operator:`", "text:end"]);
  assert.equal(partOf("NOW=$(date) make", "make"), "command", "an assigned substitution leaves the command to come");
  assert.equal(partOf("foo() { ls; }", "ls"), "command");
  assert.equal(partOf("case $x in a) ls;; esac", "ls"), "command", "a pattern's ) opens its commands");
});

test("the words in [[ ]] are no commands", () => {
  assert.deepEqual(parts('[[ -f a && ( -d b || $x == y ) ]] && ls'), [
    "keyword:[[", "option:-f", "text:a", "operator:&&", "operator:(", "option:-d", "text:b", "operator:||", "variable:$x", "text:==", "text:y", "operator:)", "keyword:]]", "operator:&&", "command:ls",
  ]);
  assert.equal(partOf("[[ ! -e x ]]", "!"), "keyword");
  assert.equal(partOf("[[ $(id -u) == 0 ]] && ls", "id"), "command");
});

test("in is a keyword after for, case and select alone", () => {
  assert.equal(partOf("for f in *.ts; do ls; done", "in"), "keyword");
  assert.equal(partOf("case $(uname) in Darwin) ls;; esac", "in"), "keyword");
  assert.equal(partOf("echo in", "in"), "text");
});

test("the value of a prefix's option is not the command it runs", () => {
  assert.deepEqual(parts("sudo -u root ls"), ["command:sudo", "option:-u", "text:root", "command:ls"]);
  assert.equal(partOf('sudo -u "$USER" ls', "ls"), "command");
  assert.deepEqual(parts("xargs -0 -n 1 wc -l"), ["command:xargs", "option:-0", "option:-n", "number:1", "command:wc", "option:-l"]);
  assert.deepEqual(parts("time -p ls"), ["keyword:time", "option:-p", "command:ls"]);
});
