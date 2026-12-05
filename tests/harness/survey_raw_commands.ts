// Survey: which real bash commands describeCommand leaves as raw shell, grouped by why.
// Reads every bash call in pi session files changed in the last N days, runs describeCommand on it,
// and counts the raw ones by their first program (after leading cd and VAR= steps).
// Usage, from this folder: node --import ./register.mjs survey_raw_commands.ts [days]   (default 2)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describeCommand } from "../../compact-tool-rows/command-format.ts";

const days = Number(process.argv[2] ?? 2);
const root = join(homedir(), ".pi/agent/sessions");
const since = Date.now() - days * 86_400_000;
const commands: string[] = [];
for (const dir of readdirSync(root)) {
  for (const file of readdirSync(join(root, dir))) {
    const path = join(root, dir, file);
    if (!file.endsWith(".jsonl") || statSync(path).mtimeMs < since) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.includes('"toolCall"') || !line.includes('"bash"')) continue;
      try {
        const content = JSON.parse(line)?.message?.content ?? [];
        for (const part of content) if (part?.type === "toolCall" && part.name === "bash" && typeof part.arguments?.command === "string") commands.push(part.arguments.command);
      } catch {}
    }
  }
}
const raw = commands.filter((command) => describeCommand(command).shell);
const firstProgram = (command: string) =>
  command.trim().replace(/^(cd\s+\S+\s*(&&|;)\s*)+/, "").replace(/^([A-Za-z_]\w*=(\$\([^)]*\)|\S+)\s*;?\s*)+/, "").split(/[\s;|&]/)[0] || "?";
const counts = new Map<string, number>();
for (const command of raw) counts.set(firstProgram(command), (counts.get(firstProgram(command)) ?? 0) + 1);
console.log(`${commands.length} bash calls, ${raw.length} raw (${Math.round((raw.length / Math.max(1, commands.length)) * 100)}%)`);
for (const [program, count] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  const sample = raw.find((command) => firstProgram(command) === program) ?? "";
  console.log(`${String(count).padStart(5)}  ${program.padEnd(14)} ${sample.replace(/\s+/g, " ").slice(0, 90)}`);
}
