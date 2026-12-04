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
export const COMMAND_VERBS = ["push", "commit", "branch", "stage", "pull", "test", "read", "find", "check", "run"] as const;
type Verb = (typeof COMMAND_VERBS)[number];

type Part = { text: string; role?: Role };

/** One step of a command line, understood: higher `rank` names the line when steps differ. */
type Step = { verb: Verb; parts: Part[]; rank: number };

const RANK: Record<Verb, number> = { push: 6, commit: 5, branch: 4, test: 4, stage: 3, pull: 3, read: 2, find: 2, check: 1, run: 1 };

/** A step that only prints a separator or a note (`echo ---`): understood, and left off the row. */
const NOISE: Step = { verb: "run", parts: [], rank: -1 };

const LEADING_CD = /^\s*cd\s+(?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s;&|]+)\s*(?:&&|;)\s*/;

/** A command without the `cd <dir> &&` (or `;`) steps it starts with: the folder only repeats where the call runs. */
export function withoutLeadingCd(command: string): string {
  let rest = command;
  for (let match = LEADING_CD.exec(rest); match && rest.length > match[0].length; match = LEADING_CD.exec(rest)) rest = rest.slice(match[0].length);
  return rest;
}

/** The parts of `line` between top-level separators (outside quotes): `&&`, `||` and `;`, or `|` alone. */
function splitOutsideQuotes(line: string, pipes: boolean): string[] {
  const parts: string[] = [];
  let quote = "";
  let from = 0;
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (quote) {
      if (char === "\\" && quote === '"') at++;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (!pipes && (line.startsWith("&&", at) || line.startsWith("||", at))) {
      parts.push(line.slice(from, at));
      from = at + 2;
      at++;
    } else if (!pipes && char === ";") {
      parts.push(line.slice(from, at));
      from = at + 1;
    } else if (pipes && char === "|" && line[at + 1] !== "|" && line[at - 1] !== "|") {
      parts.push(line.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(line.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** Shell words without their quotes. */
function words(step: string): string[] {
  return (step.match(/(?:[^\s'"]+|'[^']*'|"(?:\\.|[^"\\])*")+/g) ?? []).map((word) => word.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"/g, "$1$2"));
}

const basename = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;
const WRAPPERS = new Set(["env", "time", "nice", "command", "exec", "sudo", "nohup"]);
const REDIRECT = /^(\d*>>?|&>>?|<|\d*>&\d*)(.*)$/;

/** The words of a step's first command, without wrappers (`gtimeout 90`, `env`, `VAR=x`) and redirections. */
function commandWords(step: string): string[] {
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

/** The arguments that are not options, skipping the values of the options named in `valued`. */
function operands(args: string[], valued: string[] = []): string[] {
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
const file = (path: string): Part => ({ text: basename(path), role: "file" });

/** Files as named parts: one by its name, several as "N files". */
function files(paths: string[]): Part[] {
  return paths.length === 1 ? [file(paths[0])] : [{ text: `${paths.length} files` }];
}

/** "git status" as parts: git is the command and its subcommand an argument, as zsh colours them. */
const gitWords = (sub: string): (Part | string)[] => [{ text: "git", role: "command" }, ` ${sub}`];

function gitStep(args: string[]): Step | undefined {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  const sub = args[i];
  const rest = args.slice(i + 1);
  switch (sub) {
    case "commit": {
      const at = rest.findIndex((arg) => /^(-[a-z]*m|--message)$/.test(arg));
      const subject = ((at >= 0 ? rest[at + 1] : rest.find((arg) => arg.startsWith("--message="))?.slice(10)) ?? "").split("\n")[0];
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
      const name = at >= 0 ? rest[at + 1] : operands(rest)[0];
      return name ? step("branch", { text: name, role: "ref" }) : undefined;
    }
    case "diff":
    case "show":
    case "log": {
      // Paths name what is looked at; a commit or a range (HEAD~1, a..b) does not read as a file.
      const paths = operands(rest, ["-n", "--format", "--pretty"]).filter((arg) => arg.includes("/") || /\.\w+$/.test(arg));
      return paths.length ? step("check", ...gitWords(sub), " ", ...files(paths)) : step("check", ...gitWords(sub));
    }
    case "status":
    case "rev-parse":
    case "remote":
      return step("check", ...gitWords(sub));
    default:
      return undefined;
  }
}

const SCRIPT = /\.(ts|mts|js|mjs|cjs|py|sh)$/;
const TEST_RUNNERS = new Set(["pytest", "vitest", "jest"]);

/** One step understood, or undefined when it is not a command this knows. */
function describeStep(text: string): Step | undefined {
  const all = commandWords(text);
  const program = basename(all[0] ?? "");
  const args = all.slice(1);
  if (program === "git") return gitStep(args);
  if (program === "echo" || program === "printf") return NOISE;
  if (program === "sed") {
    const range = args.includes("-n") ? operands(args, ["-e"]).find((arg) => /^\d+,\d+p$/.test(arg)) : undefined;
    const path = operands(args, ["-e"]).filter((arg) => arg !== range).pop();
    return range && path ? step("read", file(path), ` ${range.slice(0, -1).replace(",", "-")}`) : undefined;
  }
  if (program === "cat" || program === "head" || program === "tail") {
    const path = operands(args, ["-n", "-c"]).pop();
    return path ? step("read", file(path)) : undefined;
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
  if (TEST_RUNNERS.has(program)) {
    const target = operands(args)[0];
    return target ? step("test", file(target)) : step("test", program);
  }
  if (["node", "python", "python3", "tsx", "bun", "deno", "bash", "sh", "zsh"].includes(program)) {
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

/** Parts joined into text, with the spans of the parts that carry a role. */
function assemble(parts: Part[]): { text: string; spans: Span[] } {
  let text = "";
  const spans: Span[] = [];
  for (const part of parts) {
    if (part.role) spans.push({ from: text.length, to: text.length + part.text.length, role: part.role });
    text += part.text;
  }
  return { text, spans };
}

/**
 * What a command line does: the step that matters most names it ("commit" and its subject), steps
 * with the same verb add their text, and a read or a check adds the other reads and checks. A line
 * with any step this does not know stays a shell line, so nothing it does is hidden.
 */
export function describeCommand(command: string): CommandView {
  const line = withoutLeadingCd(command.trim());
  const described = splitOutsideQuotes(line, false).map(describeStep);
  const steps = described.filter((one) => one !== NOISE);
  if (steps.length === 0 || steps.some((one) => one === undefined)) return { verb: "run", text: line, shell: true, spans: shellSpans(line) };
  const known = steps as Step[];
  const main = known.reduce((best, one) => (one.rank > best.rank ? one : best));
  const commit = known.find((one) => one.verb === "commit");
  if (main.verb === "push" && commit) return { verb: "push", shell: false, ...assemble([...commit.parts, { text: " → " }, ...main.parts]) };
  const parts = [...main.parts];
  for (const one of known) {
    if (one === main) continue;
    if (one.verb === main.verb) {
      // A second git check drops its "git ": "git status · diff".
      const [first, second, ...rest] = one.parts;
      const dropGit = one.verb === "check" && first?.text === "git" && second !== undefined;
      parts.push({ text: " · " }, ...(dropGit ? [{ ...second, text: second.text.trimStart() }, ...rest] : one.parts));
    } else if (main.rank <= RANK.read && one.rank <= RANK.read) parts.push({ text: ` · ${one.verb} ` }, ...one.parts);
  }
  return { verb: main.verb, shell: false, ...assemble(parts) };
}
