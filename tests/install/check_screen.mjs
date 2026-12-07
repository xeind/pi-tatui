// Check text captures of pi's screen (rex capture --unwrap): no line wider than `cols`, and no
// style code shown as text, which is what a style code cut in half looks like on screen.
// Usage: node check_screen.mjs <cols> <capture-file>...   Exits 1 and lists each fault.
import { readFileSync } from "node:fs";

const cols = Number(process.argv[2]);
const faults = [];
let lines = 0;
for (const file of process.argv.slice(3)) {
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      lines++;
      const width = [...line.replace(/\s+$/, "")].length;
      if (width > cols) faults.push(`${file}:${index + 1}: ${width} columns, wider than ${cols}`);
      if (/\x1b|\[[0-9;:]*m/.test(line)) faults.push(`${file}:${index + 1}: a style code drawn as text: ${JSON.stringify(line)}`);
    });
}
if (faults.length > 0) {
  console.log(faults.join("\n"));
  process.exit(1);
}
console.log(`ok · ${lines} lines in ${process.argv.length - 3} captures, none wider than ${cols}, no style code as text`);
