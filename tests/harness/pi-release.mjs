// The pi release the harness tests against: the newest one installed under
// ~/.pi/agent/install/releases/, the pi the user runs. PI_TATUI_PI_RELEASE overrides it with a
// version installed there, or the path of a node_modules folder (a temporary install).
import { readdirSync } from "node:fs";
import { homedir } from "node:os";

const RELEASES = `${homedir()}/.pi/agent/install/releases`;
const order = (a, b) => a.split(".").map(Number).reduce((diff, part, i) => diff || part - Number(b.split(".")[i]), 0);
const override = process.env.PI_TATUI_PI_RELEASE;

/** The release's version, or the override as given. */
export const PI_RELEASE = override || readdirSync(RELEASES).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(order).at(-1);
/** Its node_modules folder, with a trailing slash. */
export const PI_MODULES = override?.includes("/") ? `${override.replace(/\/$/, "")}/` : `${RELEASES}/${PI_RELEASE}/node_modules/`;
/** pi's theme module in that release, which tests import for a real theme. */
export const PI_THEME = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`;
