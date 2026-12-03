// The parts of a shell command line, for colouring sh, bash and zsh code blocks. highlight.js's
// bash grammar colours only keywords, a few builtins, strings, variables and comments, so a line
// such as `sudo cp a b && sudo apparmor_parser -r b` comes out in one colour. This marks the
// command word of each simple command, its options, and the operators between commands too.

export type ShellPart = "command" | "keyword" | "option" | "string" | "variable" | "operator" | "comment" | "number" | "text";
export type ShellToken = { text: string; part: ShellPart };

/** Fence languages drawn with these parts. */
export const SHELL_LANGUAGES = new Set(["sh", "bash", "zsh", "shell", "console", "shellsession", "ksh"]);

const KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "in", "function", "select", "time", "!", "{", "}", "[[", "]]"]);
/** Commands that run the word after them, so that word is a command too. */
const PREFIXES = new Set(["sudo", "doas", "env", "nohup", "exec", "command", "builtin", "nice", "xargs", "watch", "time"]);
const OPERATOR = /^(?:&&|\|\||\|&|;;|&>>|&>|\d*(?:>>|>&|>\||>|<<<|<<-|<<|<&|<>|<)(?:&?\d+-?)?|[|;&()`])/;
const WORD = /^[^\s'"$|;&<>()`]+/;
const VARIABLE = /^\$(?:\{[^}]*\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/;

/** Split `code` (any number of lines) into tokens whose texts join back to exactly `code`. */
export function shellTokens(code: string): ShellToken[] {
  const out: ShellToken[] = [];
  let rest = code;
  // True where the next word names a command: the start, after a newline or an operator, after a keyword or prefix.
  let commandNext = true;
  // True after a prefix such as sudo, whose own options come before the command it runs.
  let prefixed = false;
  const push = (text: string, part: ShellPart) => {
    const last = out[out.length - 1];
    if (last && last.part === part) last.text += text;
    else out.push({ text, part });
    rest = rest.slice(text.length);
  };
  while (rest) {
    const head = rest[0];
    let match: RegExpMatchArray | null;
    if (rest.startsWith("\\\n")) {
      push("\\\n", "text"); // A continued line goes on with the same command.
    } else if (head === "\n") {
      push("\n", "text");
      commandNext = true;
      prefixed = false;
    } else if ((match = rest.match(/^[ \t]+/))) {
      push(match[0], "text");
    } else if (head === "#" && (out.length === 0 || /\s$/.test(out[out.length - 1].text))) {
      push(rest.match(/^[^\n]*/)![0], "comment");
    } else if (head === "'") {
      push(rest.match(/^'[^']*'?/)![0], "string");
      commandNext = false;
    } else if (head === '"' || rest.startsWith("$'")) {
      push(rest.match(head === '"' ? /^"(?:\\[\s\S]|[^"\\])*"?/ : /^\$'(?:\\[\s\S]|[^'\\])*'?/)![0], "string");
      commandNext = false;
    } else if (rest.startsWith("$(")) {
      push("$(", "operator");
      commandNext = true;
    } else if ((match = rest.match(VARIABLE))) {
      push(match[0], "variable");
      commandNext = false;
    } else if ((match = rest.match(OPERATOR))) {
      push(match[0], "operator");
      // After a redirection comes its target, not a command.
      commandNext = !/[<>]/.test(match[0]);
      prefixed = false;
    } else if ((match = rest.match(WORD))) {
      const word = match[0];
      const assignment = word.match(/^[A-Za-z_][A-Za-z0-9_]*\+?=/);
      if (commandNext && assignment) {
        // NAME=value before a command: the command still comes next.
        push(assignment[0], "variable");
        if (word.length > assignment[0].length) push(word.slice(assignment[0].length), "text");
      } else if (commandNext && KEYWORDS.has(word)) {
        push(word, "keyword");
        commandNext = !["for", "case", "select", "in", "function"].includes(word);
      } else if (commandNext && prefixed && word.startsWith("-")) {
        push(word, "option"); // An option of the prefix: `sudo -E cmd`.
      } else if (commandNext) {
        push(word, "command");
        commandNext = prefixed = PREFIXES.has(word);
      } else if (word.startsWith("-") && word.length > 1) {
        push(word, "option");
      } else {
        push(word, /^\d+(?:\.\d+)?$/.test(word) ? "number" : "text");
      }
    } else {
      push(head, "text");
    }
  }
  return out;
}
