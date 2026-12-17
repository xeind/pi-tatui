import { register } from "node:module";
import { fileURLToPath } from "node:url";

// pi reads themes and settings from its agent folder. Unless the caller names one, the harnesses use
// a fixture folder in this repository, so initTheme("nightingale") finds the fixture theme on any
// machine and the user's own themes and settings change nothing. pi falls back to its `system`
// theme silently when a theme is missing, which would hide the difference.
process.env.PI_CODING_AGENT_DIR ??= fileURLToPath(new URL("./fixture-agent/", import.meta.url));
register("./hooks.mjs", import.meta.url);
