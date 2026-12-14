// The pi release the harness tests against: the newest one installed under
// ~/.pi/agent/install/releases/, the pi the user runs. PI_TATUI_PI_RELEASE overrides it with a
// version installed there, or the path of a node_modules folder (a temporary install). With no pi
// installed there, it is the pi that `npm install` put in this repository's node_modules.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const RELEASES = `${homedir()}/.pi/agent/install/releases`;
const LOCAL = fileURLToPath(new URL("../../node_modules/", import.meta.url));
const order = (a, b) => a.split(".").map(Number).reduce((diff, part, i) => diff || part - Number(b.split(".")[i]), 0);
const override = process.env.PI_TATUI_PI_RELEASE;
const installed = existsSync(RELEASES) ? readdirSync(RELEASES).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(order).at(-1) : undefined;
const local = () => JSON.parse(readFileSync(`${LOCAL}@earendil-works/pi-coding-agent/package.json`, "utf8")).version;

/** The release's version, or the override as given. */
export const PI_RELEASE = override || installed || local();
/** Its node_modules folder, with a trailing slash. */
export const PI_MODULES = override?.includes("/") ? `${override.replace(/\/$/, "")}/` : override || installed ? `${RELEASES}/${PI_RELEASE}/node_modules/` : LOCAL;
/** pi's theme module in that release, which tests import for a real theme. */
export const PI_THEME = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`;
