// What a shell command does, in words: a verb and the one thing that names it. Pure, so node:test loads it.

/**
 * What a part of a command row names; the row colours each from a theme syntax token. A summary has
 * files, subjects, branches and patterns; a shell line has commands, flags, strings, separators
 * (`operator`) and redirections.
 */
export type Role = "file" | "message" | "ref" | "pattern" | "command" | "flag" | "string" | "operator" | "redirect";

/** A stretch of a row's text, by string index, and what it names. */
export type Span = { from: number; to: number; role: Role };

/** A command row: its verb and its text, with the spans that name something. `shell` text is still a shell line. */
export type CommandView = { verb: string; text: string; shell: boolean; spans: Span[] };

/** Every verb describeCommand gives; the row's verb column is as wide as the longest. */
export const COMMAND_VERBS = ["push", "commit", "branch", "build", "stage", "pull", "delete", "stop", "test", "read", "list", "find", "fetch", "check", "run"] as const;
type Verb = (typeof COMMAND_VERBS)[number];

type Part = { text: string; role?: Role };

/** One step of a command line, understood: higher `rank` names the line when steps differ. */
type Step = { verb: Verb; parts: Part[]; rank: number };

const RANK: Record<Verb, number> = { push: 6, commit: 5, branch: 4, build: 4, test: 4, stage: 3, pull: 3, delete: 3, stop: 3, read: 2, list: 2, find: 2, fetch: 2, check: 1, run: 1 };

/**
 * A step that only prints, waits or makes way (`echo ---`, `sleep 2`, `mkdir -p out`, `rm -f /tmp/x`, a `cd`
 * in the middle, `VAR=$(…)`): understood, and left off the row.
 */
const NOISE: Step = { verb: "run", parts: [], rank: -1 };
const NOISE_PROGRAMS = new Set(["echo", "printf", "sleep", ":", "true", "done", "fi", "cd"]);

/** The rank of a step named only by its program (`rex capture`): below every step this knows. */
const PROGRAM_RANK = 0;

/** Leading `VAR=$(…)` assignments: one level of nested parentheses inside. */
const LEADING_SUBSTITUTION = /^\s*[A-Za-z_]\w*=\$\((?:[^()]|\([^()]*\))*\)\s*/;

const LEADING_CD = /^\s*cd\s+(?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s;&|]+)\s*(?:&&|;|\n)\s*/;

/** A command without the `cd <dir> &&` (or `;`, or a line break) steps it starts with: the folder only repeats where the call runs. */
export function withoutLeadingCd(command: string): string {
  let rest = command;
  for (let match = LEADING_CD.exec(rest); match && rest.length > match[0].length; match = LEADING_CD.exec(rest)) rest = rest.slice(match[0].length);
  return rest;
}

/** Each heredoc's body, from the line break before it to the end of its end line. One without its end line is left out. */
function heredocBodies(text: string): Map<number, number> {
  const bodies = new Map<number, number>();
  const endLines = new Map<string, number[]>();
  for (const match of text.matchAll(/^\t*(\w+)$/gm)) {
    const ends = endLines.get(match[1]) ?? [];
    ends.push(match.index + match[0].length);
    endLines.set(match[1], ends);
  }
  const opening = /(?<!<)<<-?[ \t]*(?:\\|(['"]?))(\w+)\1[^\n]*/g;
  for (let match = opening.exec(text); match; match = opening.exec(text)) {
    const from = opening.lastIndex;
    const to = endLines.get(match[2])?.find((end) => end > from);
    if (to === undefined) continue;
    bodies.set(from, to);
    opening.lastIndex = to;
  }
  return bodies;
}

/**
 * The parts of `line` between top-level separators (outside quotes and `$( … )`): `&&`, `||`, `;` and a line
 * break, or `|` alone. Comments and the bodies of top-level heredocs are in no part.
 */
export function splitOutsideQuotes(line: string, pipes: boolean): string[] {
  const bodyEnds = heredocBodies(line);
  const parts: string[] = [];
  let quote = "";
  let depth = 0;
  let from = 0;
  let opensHeredoc = false;
  const endPart = (at: number, next: number) => {
    parts.push(line.slice(from, at));
    from = next;
  };
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    const bodyEnd = quote === "'" ? undefined : bodyEnds.get(at);
    if (bodyEnd !== undefined) {
      if (!quote && depth === 0) endPart(at, bodyEnd);
      opensHeredoc = false;
      at = bodyEnd - 1;
      continue;
    }
    if (quote) {
      if (char === "\\" && quote === '"') at++;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "\\") at++;
    else if (char === "'" || char === '"') quote = char;
    else if (char === "#" && /^$|[\s;]/.test(line[at - 1] ?? "")) {
      const lineEnd = line.indexOf("\n", at);
      const commentEnd = lineEnd < 0 ? line.length : lineEnd;
      if (depth === 0) endPart(at, commentEnd);
      at = commentEnd - 1;
    } else if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (!pipes && (line.startsWith("&&", at) || line.startsWith("||", at))) {
      endPart(at, at + 2);
      at++;
    } else if (!pipes && char === ";") endPart(at, at + 1);
    else if (char === "<" && line[at - 1] !== "<" && /^<<-?[ \t]*[\\'"]?[A-Za-z_]/.test(line.slice(at, at + 9))) opensHeredoc = true;
    else if (!pipes && char === "\n") {
      if (opensHeredoc) {
        // Its end line is not written yet: all that follows is its body.
        endPart(at, line.length);
        break;
      }
      // A line that ends in a pipe goes on in the next one.
      if (!/\|\s*$/.test(line.slice(from, at))) endPart(at, at + 1);
    } else if (pipes && char === "|" && line[at + 1] !== "|" && line[at - 1] !== "|") endPart(at, at + 1);
  }
  endPart(line.length, line.length);
  return parts.map((part) => part.replace(/\\\n/g, "").trim()).filter(Boolean);
}

/** Quoted text: `"$(cat <<'EOF' … EOF)"` (its text is the heredoc's body, which may hold quotes), '…' or "…". */
const QUOTED = String.raw`"\$\(cat <<-?[ \t]*(['"]?)(\w+)\1\n([^]*?)\n\t*\2\s*\)"|'([^']*)'|"((?:\\.|[^"\\])*)"`;
const WORD = new RegExp(String.raw`(?:[^\s'"]+|${QUOTED})+`, "g");
const QUOTED_TEXT = new RegExp(QUOTED, "g");

/** Shell words without their quotes. */
function words(step: string): string[] {
  return (step.match(WORD) ?? []).map((word) => word.replace(QUOTED_TEXT, "$3$4$5"));
}

const basename = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;
/** A file's name, or for a glob its folder too: `rex/*.lua`. */
const fileName = (path: string) => (basename(path).includes("*") ? path.split("/").slice(-2).join("/") : basename(path));
const WRAPPERS = new Set(["env", "time", "nice", "command", "exec", "sudo", "nohup"]);
const REDIRECT = /^(\d*>>?|&>>?|<|\d*>&\d*)(.*)$/;

/** The words of a step's first command, without wrappers (`gtimeout 90`, `env`, `VAR=x`) and redirections. */
export function commandWords(step: string): string[] {
  const all = words(splitOutsideQuotes(step, true)[0] ?? "");
  const kept: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const match = REDIRECT.exec(all[i]);
    if (match) {
      if (match[2] === "" && !/&\d*$/.test(match[1])) i++;
      continue;
    }
    kept.push(all[i]);
  }
  while (kept.length) {
    const first = kept[0];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first) || WRAPPERS.has(first)) kept.shift();
    else if (first === "gtimeout" || first === "timeout") {
      kept.shift();
      while (kept[0]?.startsWith("-")) kept.splice(0, /^-[sk]$/.test(kept[0]) ? 2 : 1);
      kept.shift();
    } else break;
  }
  return kept;
}

/** The file a step's first command writes its output to, or undefined: `> a.txt`, `>>a.txt`, `&> a.txt`. */
function writtenFile(step: string): string | undefined {
  const all = words(splitOutsideQuotes(step, true)[0] ?? "");
  for (const [i, word] of all.entries()) {
    const match = /^[1&]?>>?(?!&)(.*)$/.exec(word);
    const path = match && (match[1] || all[i + 1]);
    if (path && !path.startsWith("/dev/")) return path;
  }
  return undefined;
}

/** The arguments that are not options, skipping the values of the options named in `valued`. */
export function operands(args: string[], valued: string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (valued.includes(args[i])) i++;
    else if (!args[i].startsWith("-")) out.push(args[i]);
  }
  return out;
}

const step = (verb: Verb, ...parts: (Part | string)[]): Step => ({
  verb,
  parts: parts.map((part) => (typeof part === "string" ? { text: part } : part)),
  rank: RANK[verb],
});
const file = (path: string): Part => ({ text: fileName(path), role: "file" });

/** Files as named parts: one by its name, several as "N files". */
function files(paths: string[]): Part[] {
  return paths.length === 1 ? [file(paths[0])] : [{ text: `${paths.length} files` }];
}

/** "git status" as parts: git is the command and its subcommand an argument, as zsh colours them. */
const gitWords = (sub: string): (Part | string)[] => [{ text: "git", role: "command" }, ` ${sub}`];

/**
 * The paths among a git subcommand's arguments: those after `--`, else `.` and names with a file extension. A
 * branch, a commit or a range (origin/main, HEAD~1, release/1.2, a..b) is none.
 */
function gitPaths(args: string[], valued: string[] = []): string[] {
  const separator = args.indexOf("--");
  if (separator >= 0) return args.slice(separator + 1);
  return operands(args, valued).filter((arg) => arg === "." || (/\.[A-Za-z]\w*$/.test(arg) && !arg.includes("..")));
}

function gitStep(args: string[]): Step | undefined {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  const sub = args[i];
  const rest = args.slice(i + 1);
  switch (sub) {
    case "commit": {
      const at = rest.findIndex((arg) => /^(-[a-z]*m|--message)$/.test(arg));
      const message = (at >= 0 ? rest[at + 1] : rest.find((arg) => arg.startsWith("--message="))?.slice(10)) ?? "";
      const subject = message.trimStart().split("\n")[0];
      return subject ? step("commit", { text: subject, role: "message" }) : step("commit", "commit");
    }
    case "push":
    case "pull":
    case "fetch": {
      const [remote, branch] = operands(rest, ["-o", "--push-option", "--repo"]);
      const refs: (Part | string)[] = [{ text: remote ?? "origin", role: "ref" }];
      if (branch) refs.push(" ", { text: branch, role: "ref" });
      return step(sub === "push" ? "push" : "pull", ...refs);
    }
    case "add": {
      const paths = operands(rest);
      const all = rest.some((arg) => arg === "-A" || arg === "--all") || paths.includes(".");
      return all ? step("stage", "all changes") : step("stage", ...files(paths));
    }
    case "apply":
      return rest.includes("--cached") || rest.includes("--index") ? step("stage", ...operands(rest).map(file)) : undefined;
    case "switch":
    case "checkout": {
      const at = rest.findIndex((arg) => /^-[cCbB]$/.test(arg));
      const paths = sub === "checkout" && at < 0 ? gitPaths(rest) : [];
      if (paths.length) return step("run", ...gitWords(sub), " ", ...files(paths));
      const name = at >= 0 ? rest[at + 1] : operands(rest)[0];
      return name ? step("branch", { text: name, role: "ref" }) : undefined;
    }
    case "diff":
    case "show":
    case "log": {
      const paths = gitPaths(rest, ["-n", "--format", "--pretty"]);
      return paths.length ? step("check", ...gitWords(sub), " ", ...files(paths)) : step("check", ...gitWords(sub));
    }
    case "status":
    case "rev-parse":
    case "remote":
      return step("check", ...gitWords(sub));
    default:
      return sub ? programStep(["git", sub]) : undefined;
  }
}

const SCRIPT = /\.(ts|mts|js|mjs|cjs|py|sh)$/;
const TEST_RUNNERS = new Set(["pytest", "vitest", "jest"]);

/**
 * A step named by its program and up to two subcommands (`rex capture`, `gh pr checks`), or undefined
 * when its first word is not a program name (`[`, `if`, `$x`, `f()`).
 */
function programStep(all: string[]): Step | undefined {
  const program = basename(all[0] ?? "");
  if (!/^[A-Za-z0-9][\w.+-]*$/.test(program)) return undefined;
  const subcommands: string[] = [];
  for (const word of all.slice(1)) {
    if (subcommands.length === 2 || !/^[a-z][a-z0-9-]*$/.test(word)) break;
    subcommands.push(word);
  }
  return { verb: "run", parts: [{ text: program, role: "command" }, ...(subcommands.length ? [{ text: ` ${subcommands.join(" ")}` }] : [])], rank: PROGRAM_RANK };
}

const TEMPORARY = /^(\/tmp\/|\/private\/tmp\/|\$\{?TMPDIR)/;

/** One step understood: by what it does, else by its program; undefined when it names no program. */
function describeStep(text: string): Step | undefined {
  let rest = text;
  for (let match = LEADING_SUBSTITUTION.exec(rest); match; match = LEADING_SUBSTITUTION.exec(rest)) rest = rest.slice(match[0].length);
  const all = commandWords(rest);
  if (all.length === 0) return NOISE;
  const written = basename(all[0]) === "cat" ? writtenFile(rest) : undefined;
  if (written) return { verb: "run", parts: [{ text: "cat", role: "command" }, { text: " " }, { text: ">", role: "redirect" }, { text: " " }, file(written)], rank: PROGRAM_RANK };
  return knownStep(all) ?? programStep(all);
}

/** A step this knows by what it does, or undefined. */
function knownStep(all: string[]): Step | undefined {
  const program = basename(all[0]);
  const args = all.slice(1);
  if (program === "git") return gitStep(args);
  if (NOISE_PROGRAMS.has(program)) return NOISE;
  if (program === "mkdir" && args.includes("-p")) return NOISE;
  if (program === "rm") {
    const paths = operands(args);
    if (paths.length === 0) return undefined;
    return paths.every((path) => TEMPORARY.test(path)) ? NOISE : step("delete", ...files(paths));
  }
  if (program === "sed") {
    // sed -n prints what it is told to: a read. Without -n it rewrites its input, which is not a read.
    if (!args.includes("-n")) return undefined;
    const range = args.find((arg) => /^\d+,\d+p$/.test(arg));
    // The script is the first operand, unless -e gave it.
    const paths = operands(args, ["-e"]).slice(args.includes("-e") ? 0 : 1);
    const path = paths.pop();
    if (!path) return undefined;
    return range ? step("read", file(path), ` ${range.slice(0, -1).replace(",", "-")}`) : step("read", file(path));
  }
  if (program === "cat" || program === "head" || program === "tail" || program === "wc" || program === "stat") {
    const paths = operands(args, program === "stat" ? ["-c", "-f"] : program === "cat" || program === "wc" ? [] : ["-c", "-n"]);
    if (paths.length === 0) return undefined;
    return program === "wc" || program === "stat" ? step("read", ...files(paths)) : step("read", file(paths[paths.length - 1]));
  }
  if (program === "jq") {
    const [, ...paths] = operands(args, ["--arg", "--argjson", "--indent"]);
    return paths.length ? step("read", ...files(paths)) : undefined;
  }
  if (program === "ls" || program === "du") {
    const paths = operands(args, program === "du" ? ["-d"] : []);
    return paths.length ? step("list", ...files(paths)) : step("list", ".");
  }
  if (program === "find") {
    const at = args.findIndex((arg) => /^-i?(name|path)$/.test(arg));
    if (at >= 0 && args[at + 1]) return step("find", { text: args[at + 1], role: "pattern" });
    const start = args.find((arg) => !arg.startsWith("-"));
    return start ? step("find", file(start)) : undefined;
  }
  if (program === "curl" || program === "wget") {
    const url = args.find((arg) => /^https?:\/\//.test(arg));
    return url ? step("fetch", url.replace(/^https?:\/\//, "").replace(/[?#].*$/, "")) : undefined;
  }
  if (program === "gh" && args[0] === "api") {
    const [path] = operands(args.slice(1), ["--jq", "-q", "-H", "--header", "-X", "--method", "-f", "-F", "--field", "--raw-field"]);
    return path ? step("fetch", path.replace(/^\/?repos\//, "")) : undefined;
  }
  if (program === "ps" || program === "pgrep") return step("check", { text: program, role: "command" });
  if (program === "kill" || program === "pkill") {
    const targets = operands(args, ["-s"]);
    if (targets.length === 0) return undefined;
    return step("stop", targets.length === 1 ? targets[0] : `${targets.length} processes`);
  }
  if (program === "rg" || program === "grep") {
    const valued = ["-e", "-g", "-t", "-T", "-A", "-B", "-C", "-m", "-f", "--glob", "--type", "--max-count"];
    const pattern = args.includes("-e") ? args[args.indexOf("-e") + 1] : operands(args, valued)[0];
    return pattern ? step("find", { text: pattern, role: "pattern" }) : undefined;
  }
  if (program === "node" && args.includes("--test")) {
    const tests = operands(args, ["--import", "--require", "-r"]);
    return tests.length ? step("test", ...files(tests)) : step("test", "node --test");
  }
  if (["npm", "pnpm", "yarn", "bun"].includes(program) && (args[0] === "test" || (args[0] === "run" && args[1] === "test"))) {
    return step("test", `${program} test`);
  }
  if ((program === "cargo" || program === "go") && args[0] === "test") return step("test", `${program} test`);
  if (["npm", "pnpm", "yarn", "bun"].includes(program) && (args[0] === "build" || (args[0] === "run" && args[1] === "build"))) {
    return step("build", `${program} build`);
  }
  if ((program === "cargo" || program === "go") && args[0] === "build") return step("build", `${program} build`);
  if (TEST_RUNNERS.has(program)) {
    const target = operands(args)[0];
    return target ? step("test", file(target)) : step("test", program);
  }
  if (["node", "python", "python3", "tsx", "bun", "deno", "bash", "sh", "zsh"].includes(program)) {
    // Code given on the command line: the language names it; the code is one click away.
    if (args.includes(program.startsWith("python") || ["bash", "sh", "zsh"].includes(program) ? "-c" : "-e") || args.includes("--eval")) {
      return step("run", `inline ${program.replace(/\d+$/, "")}`);
    }
    const script = operands(args, ["--import", "--require", "-r", "-m"]).find((arg) => SCRIPT.test(arg));
    return script ? step("run", file(script)) : undefined;
  }
  // A script run by its path: ./verify.sh, scripts/build.mjs.
  if (all[0]?.includes("/") && SCRIPT.test(all[0])) return step("run", file(all[0]));
  return undefined;
}

const SHELL_TOKEN = /(\d*>&\d*|&&|\|\||[|;]|\d*>>?|<)|('[^']*'?|"(?:\\.|[^"\\])*"?)|([^\s|;&<>'"]+)/g;

/**
 * A shell line marked the way zsh-syntax-highlighting reads it as it is typed: the command that
 * starts each step, its flags, quoted strings, the separators between steps, and redirections.
 */
function shellSpans(line: string): Span[] {
  const spans: Span[] = [];
  let commandNext = true;
  for (const match of line.matchAll(SHELL_TOKEN)) {
    const [token, operator, quoted] = match;
    const from = match.index;
    const role: Role | undefined = operator
      ? /[<>]/.test(operator)
        ? "redirect"
        : "operator"
      : quoted
        ? "string"
        : commandNext && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)
          ? "command"
          : token.startsWith("-")
            ? "flag"
            : undefined;
    if (role) spans.push({ from, to: from + token.length, role });
    if (operator) commandNext = !/>|</.test(operator);
    else if (role === "command") commandNext = false;
  }
  return spans;
}

const joinLines = (text: string) => text.replace(/\s*\n\s*/g, " ");

/** Parts joined into one line of text, with the spans of the parts that carry a role. */
function assemble(parts: Part[]): { text: string; spans: Span[] } {
  let text = "";
  const spans: Span[] = [];
  for (const part of parts) {
    const shown = joinLines(part.text);
    if (part.role) spans.push({ from: text.length, to: text.length + shown.length, role: part.role });
    text += shown;
  }
  return { text, spans };
}

/**
 * What a command line does: the step that matters most names it ("commit" and its subject), steps
 * with the same verb add their text, a read or a check adds the other reads and checks, and a step
 * known only by its program adds that name. A loop is named by its body. A line with a step that
 * names no program, or with nothing but noise, stays a shell line.
 */
export function describeCommand(command: string): CommandView {
  const line = withoutLeadingCd(command.trim());
  let loop = false;
  const described = splitOutsideQuotes(line, false).map((text) => {
    const head = /^(for|while|until)\s/.exec(text);
    if (head) loop = true;
    return head ? NOISE : describeStep(text.replace(/^(?:do|then|else)(?:\s+|$)/, ""));
  });
  const steps = described.filter((one) => one !== NOISE);
  if (steps.length === 0 || steps.some((one) => one === undefined)) {
    const shown = joinLines(line);
    return { verb: "run", text: shown, shell: true, spans: shellSpans(shown) };
  }
  const known = steps as Step[];
  const main = known.reduce((best, one) => (one.rank > best.rank ? one : best));
  const commit = known.find((one) => one.verb === "commit");
  if (main.verb === "push" && commit) return { verb: "push", shell: false, ...assemble([...commit.parts, { text: " → " }, ...main.parts]) };
  const parts = [...(loop ? [{ text: "loop · " }] : []), ...main.parts];
  // A step the line runs twice (`git status; …; git status`) is named once.
  const named = new Set<string>();
  const first = (one: Step) => {
    const text = `${one.verb} ${one.parts.map((part) => part.text).join("")}`;
    if (named.has(text)) return false;
    named.add(text);
    return true;
  };
  first(main);
  for (const one of known) {
    if (one === main || one.rank === PROGRAM_RANK || !first(one)) continue;
    if (one.verb === main.verb) {
      // A second git check drops its "git ": "git status · diff".
      const [first, second, ...rest] = one.parts;
      const dropGit = one.verb === "check" && first?.text === "git" && second !== undefined;
      parts.push({ text: " · " }, ...(dropGit ? [{ ...second, text: second.text.trimStart() }, ...rest] : one.parts));
    } else if (main.rank <= RANK.read && one.rank <= RANK.read) parts.push({ text: ` · ${one.verb} ` }, ...one.parts);
  }
  // Steps known only by their program come last: what the line does first, then what else it runs.
  for (const one of known) if (one !== main && one.rank === PROGRAM_RANK && first(one)) parts.push({ text: " · " }, ...one.parts);
  return { verb: main.verb, shell: false, ...assemble(parts) };
}
