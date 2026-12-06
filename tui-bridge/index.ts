// tui-bridge: draws with Vercel Labs' tui (cells, braille canvas, springs) inside pi. The API other
// extensions call is in widget.ts; this extension adds /tui-meters, a demo of it on fake data.
// pi-display's comparisons of its own drawings with tui (/tui, /tui-git, /tui-sweep) live in
// pi-display/tui-comparisons.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerMeters } from "./meters.ts";

export default function (pi: ExtensionAPI) {
  registerMeters(pi);
}
