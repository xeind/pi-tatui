// Check an unpacked pi-tatui tarball: it holds no tests, comparisons, sprites or widget code, every
// relative import resolves to a file inside it, every bare import is pi's, tui or node's, and only
// tui-bridge/paint-frame.ts loads tui at run time.
// Usage: node check_packed_imports.mjs <unpacked-dir>   Exits 1 and lists each fault.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(process.argv[2]);
// pi's extension loader maps these specifiers, typebox's two subpaths included (core/extensions/loader.js).
const HOST = new Set(["@earendil-works/pi-ai", "@earendil-works/pi-coding-agent", "@earendil-works/pi-tui", "typebox", "typebox/compile", "typebox/value"]);
const FORBIDDEN = [/^tests\//, /^tui-comparisons\//, /^tui-bridge\/(widget|meters|samples|index)\.ts$/, /\/sprites\//, /^tui-bridge\/tests\//, /node_modules\//];
const faults = [];

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules") continue;
    if (statSync(path).isDirectory()) walk(path);
    else files.push(relative(root, path));
  }
})(root);

for (const file of files) {
  if (FORBIDDEN.some((pattern) => pattern.test(file))) faults.push(`${file}: must not ship`);
}

const IMPORT = /(?:^|[;\s])(?:import|export)\s[^"';]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
for (const file of files.filter((name) => name.endsWith(".ts"))) {
  const source = readFileSync(join(root, file), "utf8");
  for (const match of source.matchAll(IMPORT)) {
    const specifier = match[1] ?? match[2];
    const statement = source.slice(match.index, match.index + match[0].length);
    const typeOnly = /^\s*;?\s*(?:import|export)\s+type\s/.test(statement) || source.slice(Math.max(0, match.index - 7), match.index).includes("typeof");
    if (specifier.startsWith(".")) {
      if (!existsSync(resolve(dirname(join(root, file)), specifier))) faults.push(`${file}: ${specifier} is not in the package`);
    } else if (specifier === "tui") {
      if (!typeOnly && file !== "tui-bridge/paint-frame.ts") faults.push(`${file}: loads tui; only tui-bridge/paint-frame.ts may`);
    } else if (!HOST.has(specifier) && !specifier.startsWith("node:")) {
      faults.push(`${file}: imports ${specifier}, which is neither pi's, tui nor node's`);
    }
  }
}

if (faults.length > 0) {
  console.log(faults.join("\n"));
  process.exit(1);
}
console.log(`ok · ${files.length} files packed; every relative import resolves inside, bare imports are pi's, tui or node's`);
