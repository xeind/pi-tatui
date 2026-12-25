// The parts of a shell command line, for colouring sh, bash and zsh code blocks. highlight.js's
// bash grammar colours only keywords, a few builtins, strings, variables and comments, so a line
// such as `sudo cp a b && sudo apparmor_parser -r b` comes out in one colour. This marks the
// command word of each simple command, its options, and the operators between commands too.

export type ShellPart = "command" | "keyword" | "option" | "string" | "variable" | "operator" | "comment" | "number" | "text";
export type ShellToken = { text: string; part: ShellPart };

/** Fence languages drawn with these parts. */
export const SHELL_LANGUAGES = new Set(["sh", "bash", "zsh", "shell", "console", "shellsession", "ksh"]);

const KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "in", "function", "select", "time", "!", "{", "}", "[["]);
/** Commands that run the word after them, so that word is a command too. */
const PREFIXES = new Set(["sudo", "doas", "env", "nohup", "exec", "command", "builtin", "nice", "xargs", "watch", "time"]);
/** The options of a prefix that take the next word as their value. */
const VALUE_OPTIONS: Record<string, readonly string[]> = {
  sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U", "-r", "-t"],
  doas: ["-u", "-C"],
  env: ["-u", "-C"],
  nice: ["-n"],
  exec: ["-a"],
  xargs: ["-n", "-P", "-I", "-L", "-d", "-s", "-E", "-a", "-J", "-R", "-S"],
  watch: ["-n", "-q"],
};
const OPERATOR = /^(?:&&|\|\||\|&|;;|&>>|&>|\d*(?:>>|>&|>\||>|<<<|<<-|<<|<&|<>|<)(?:&?\d+-?)?|[|;&()`])/;
const WORD = /^[^\s'"$|;&<>()`]+/;
const VARIABLE = /^\$(?:\{[^}]*\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/;

/** Split `code` (any number of lines) into tokens whose texts join back to exactly `code`. */
export function shellTokens(code: string): ShellToken[] {
  const out: ShellToken[] = [];
  let rest = code;
  // True where the next word names a command: the start, after a newline or an operator, after a keyword or prefix.
  let commandNext = true;
  // The prefix just read, such as sudo, whose own options come before the command it runs.
  let prefix: string | undefined;
  // True where the next word is the value of a prefix's option: `root` in `sudo -u root cmd`.
  let valueNext = false;
  // Inside [[ ]], where no word is a command.
  let inTest = false;
  // After for, case or select, until its `in`.
  let expectsIn = false;
  // What each open ( $( or ` goes back to when it closes.
  const open: { closer: string; commandNext: boolean; inTest: boolean; expectsIn: boolean }[] = [];
  const enter = (closer: string, commandAfter: boolean) => {
    open.push({ closer, commandNext: commandAfter, inTest, expectsIn });
    if (closer === "`" || rest[0] === "$") inTest = false;
    expectsIn = false;
    commandNext = !inTest;
  };
  /** Whether a $( or ` here is the value of an assignment, which leaves the command to come. */
  const assigned = () => commandNext && out.at(-1)?.part === "variable" && out.at(-1)!.text.endsWith("=");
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
      commandNext = !inTest;
      prefix = undefined;
    } else if ((match = rest.match(/^[ \t]+/))) {
      push(match[0], "text");
    } else if (head === "#" && (out.length === 0 || /\s$/.test(out[out.length - 1].text))) {
      push(rest.match(/^[^\n]*/)![0], "comment");
    } else if (head === "'") {
      push(rest.match(/^'[^']*'?/)![0], "string");
      commandNext = valueNext;
      valueNext = false;
    } else if (head === '"' || rest.startsWith("$'")) {
      push(rest.match(head === '"' ? /^"(?:\\[\s\S]|[^"\\])*"?/ : /^\$'(?:\\[\s\S]|[^'\\])*'?/)![0], "string");
      commandNext = valueNext;
      valueNext = false;
    } else if (rest.startsWith("$(")) {
      enter(")", valueNext || assigned());
      valueNext = false;
      push("$(", "operator");
    } else if ((match = rest.match(VARIABLE))) {
      push(match[0], "variable");
      commandNext = valueNext;
      valueNext = false;
    } else if ((match = rest.match(OPERATOR))) {
      const operator = match[0];
      const closed = open.at(-1)?.closer === operator ? open.pop() : undefined;
      if (closed) ({ commandNext, inTest, expectsIn } = closed);
      else if (operator === "(") enter(")", rest.startsWith("()"));
      else if (operator === "`") enter("`", valueNext || assigned());
      else {
        // After a redirection comes its target, not a command.
        commandNext = !inTest && !/[<>]/.test(operator);
        expectsIn = false;
      }
      push(operator, "operator");
      prefix = undefined;
      valueNext = false;
    } else if ((match = rest.match(WORD))) {
      const word = match[0];
      const assignment = word.match(/^[A-Za-z_][A-Za-z0-9_]*\+?=/);
      if (valueNext) {
        push(word, /^\d+(?:\.\d+)?$/.test(word) ? "number" : "text");
        valueNext = false;
      } else if (commandNext && assignment) {
        // NAME=value before a command: the command still comes next.
        push(assignment[0], "variable");
        if (word.length > assignment[0].length) push(word.slice(assignment[0].length), "text");
      } else if (commandNext && KEYWORDS.has(word)) {
        push(word, "keyword");
        commandNext = !["for", "case", "select", "in", "function", "[["].includes(word);
        expectsIn = ["for", "case", "select"].includes(word);
        inTest = word === "[[";
        if (PREFIXES.has(word)) prefix = word;
      } else if (inTest && word === "!") {
        push(word, "keyword");
      } else if ((expectsIn && word === "in") || (inTest && word === "]]")) {
        push(word, "keyword");
        expectsIn = inTest = false;
      } else if (commandNext && prefix && word.startsWith("-")) {
        push(word, "option"); // An option of the prefix: `sudo -E cmd`.
        valueNext = VALUE_OPTIONS[prefix]?.includes(word) ?? false;
      } else if (commandNext) {
        push(word, "command");
        commandNext = PREFIXES.has(word);
        prefix = commandNext ? word : undefined;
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

/** A word that is a plain argument: unquoted text with no shell meaning, or a quoted string with no expansion. */
const PLAIN_WORD = /^(?:[^\s'"\\$`|;&<>(){}[\]*?~]+|'[^']*'|"[^"$`\\]*")+$/;
/** A head or tail count: `40`, `+40` (tail from line 40). */
const COUNT = /^\+?\d+$/;
/** A sed script that prints a line or a range of lines: `10p`, `10,80p`, `10,$p`. */
const SED_PRINT = /^\d+(?:,(?:\d+|\$))?p$/;

/**
 * The one file a command prints unchanged, so its output can be coloured as that file's code:
 * `cat f`, `head -n 40 f`, `tail -20 f`, `sed -n '10,80p' f`. Undefined for anything else,
 * including pipes, redirects, chains, globs, expansions, several files, and `cat -n`, whose
 * line numbers are not code.
 */
export function printedFile(command: string): string | undefined {
  const words = command.trim().split(/\s+/);
  if (!words.every((word) => PLAIN_WORD.test(word))) return undefined;
  const [verb, ...args] = words.map((word) => word.replace(/'([^']*)'|"([^"]*)"/g, "$1$2"));
  const files: string[] = [];
  let script = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("-") || arg === "-") files.push(arg);
    else if (verb === "head" || verb === "tail") {
      if (arg === "-n" || arg === "-c") {
        if (!COUNT.test(args[++i] ?? "")) return undefined;
      } else if (!/^-[nc]?\d+$|^--(?:lines|bytes)=\+?\d+$|^-[qfF]$/.test(arg)) return undefined;
    } else if (verb === "sed" && arg === "-n" && !script) {
      if (!SED_PRINT.test(args[++i] ?? "")) return undefined;
      script = true;
    } else return undefined;
  }
  if (verb === "sed" ? !script : verb !== "cat" && verb !== "head" && verb !== "tail") return undefined;
  return files.length === 1 && files[0] !== "-" ? files[0] : undefined;
}
