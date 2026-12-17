// The harness tests pi-tatui against the pi the user runs: the newest release under
// ~/.pi/agent/install/releases/, or the one PI_TATUI_PI_RELEASE names (a version there, or a
// node_modules folder, such as a temporary install for check_pi_update.sh).
//   - hooks.mjs resolves pi's packages from that release;
//   - no harness or test file pins an older release by path;
//   - the override moves the hooks to the release it names.
// Usage, from this folder: node --import ./register.mjs check_pi_release.ts
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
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
if (!resolved.startsWith(PI_MODULES)) failures.push(`hooks.mjs resolves pi to ${resolved}, not ${PI_MODULES}`);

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

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · the harness runs pi ${PI_RELEASE}${process.env.PI_TATUI_PI_RELEASE ? " (override)" : newest ? ", the newest installed" : " from this repository's node_modules"}${older ? `; the override reaches ${older}` : ""}`);
process.exit(failures.length ? 1 : 0);
