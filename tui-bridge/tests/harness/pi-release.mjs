// The pi release tui-bridge's tests run against: the loader maps pi's packages to it, and tests
// read pi's theme module from it. It is the newest release installed under
// ~/.pi/agent/install/releases/. PI_TATUI_PI_RELEASE overrides it with a version installed there,
// or the path of a node_modules folder. tsconfig.json names the same release for the typecheck.
import { readdirSync } from "node:fs";
import { homedir } from "node:os";

const RELEASES = `${homedir()}/.pi/agent/install/releases`;
const order = (a, b) => a.split(".").map(Number).reduce((diff, part, i) => diff || part - Number(b.split(".")[i]), 0);
const override = process.env.PI_TATUI_PI_RELEASE;

const release = override || readdirSync(RELEASES).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(order).at(-1);
export const PI_MODULES = override?.includes("/") ? `${override.replace(/\/$/, "")}/` : `${RELEASES}/${release}/node_modules/`;
