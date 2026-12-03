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
