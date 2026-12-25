// The harness tests pi-tatui against the pi the user runs: the newest release under
// ~/.pi/agent/install/releases/, or the one PI_TATUI_PI_RELEASE names (a version there, or a
// node_modules folder, such as a temporary install for check_pi_update.sh).
//   - hooks.mjs resolves pi's packages and typebox's subpaths from that release, also when its path holds a link;
//   - no harness or test file pins an older release by path;
//   - the override moves the hooks to the release it names.
// Usage, from this folder: node --import ./register.mjs check_pi_release.ts
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PI_MODULES, PI_RELEASE } from "./pi-release.mjs";

const RELEASES = `${homedir()}/.pi/agent/install/releases`;
const TESTS = fileURLToPath(new URL("../", import.meta.url));
// With no pi installed there, pi-release.mjs falls back to this repository's node_modules.
const versions = existsSync(RELEASES) ? readdirSync(RELEASES).filter((name) => /^\d+\.\d+\.\d+$/.test(name)) : [];
const order = (a: string, b: string) => a.split(".").map(Number).reduce((diff, part, i) => diff || part - Number(b.split(".")[i]), 0);
const newest = [...versions].sort(order).at(-1);
const failures: string[] = [];

if (!process.env.PI_TATUI_PI_RELEASE && newest && PI_RELEASE !== newest) failures.push(`the harness runs pi ${PI_RELEASE}, the newest installed is ${newest}`);
const resolved = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
const modules = `${realpathSync(PI_MODULES)}/`;
if (!resolved.startsWith(modules)) failures.push(`hooks.mjs resolves pi to ${resolved}, not ${modules}`);

const compiler = fileURLToPath(import.meta.resolve("typebox/compile"));
if (!compiler.startsWith(modules)) failures.push(`hooks.mjs resolves typebox/compile to ${compiler}, not ${modules}`);

const pinned: string[] = [];
const walk = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(`${dir}${entry.name}/`);
    else if (/\.(ts|mjs)$/.test(entry.name)) {
      for (const [, version] of readFileSync(`${dir}${entry.name}`, "utf8").matchAll(/releases\/(\d+\.\d+\.\d+)\//g)) {
        if (newest && order(version, newest) < 0) pinned.push(`${dir.slice(TESTS.length)}${entry.name} (${version})`);
      }
    }
  }
};
walk(TESTS);
if (pinned.length) failures.push(`pinned to an older pi: ${[...new Set(pinned)].join(", ")}`);

// The override: an older installed release, when there is one.
const older = [...versions].sort(order).at(-2);
if (older) {
  const moved = execFileSync(process.execPath, ["--import", "./register.mjs", "--input-type=module", "-e", 'console.log(import.meta.resolve("@earendil-works/pi-coding-agent"))'], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    env: { ...process.env, PI_TATUI_PI_RELEASE: older },
    encoding: "utf8",
  }).trim();
  if (!moved.includes(`/releases/${older}/`)) failures.push(`PI_TATUI_PI_RELEASE=${older} resolves pi to ${moved}`);
}

// A release named by a path with a link in it, as every folder under macOS's /tmp is.
if (!process.env.PI_TATUI_PI_RELEASE) {
  const folder = mkdtempSync(join(tmpdir(), "pi-release-"));
  symlinkSync(PI_MODULES, join(folder, "node_modules"));
  const linked = spawnSync(process.execPath, ["--import", "./register.mjs", "check_pi_release.ts"], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    env: { ...process.env, PI_TATUI_PI_RELEASE: join(folder, "node_modules") },
    encoding: "utf8",
  });
  if (linked.status !== 0) failures.push(`through a link to the same release: ${linked.stdout.trim() || linked.stderr.trim()}`);
  rmSync(folder, { recursive: true });
}

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · the harness runs pi ${PI_RELEASE}${process.env.PI_TATUI_PI_RELEASE ? " (override)" : newest ? ", the newest installed" : " from this repository's node_modules"}${older ? `; the override reaches ${older}` : ""}`);
process.exit(failures.length ? 1 : 0);
