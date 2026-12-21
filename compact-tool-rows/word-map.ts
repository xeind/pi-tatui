// The word map's place in pi: it gets pi's screen from a widget that draws nothing, as the scrollbar
// map does, so wordTargets() can place the tagged words on it.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { attachWordMap } from "./word-tags.ts";

export function registerWordMap(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    // Pi gives an extension its screen only through a widget, so this one draws nothing.
    ctx.ui?.setWidget("word-map", (tui) => {
      attachWordMap(tui);
      return { render: () => [], invalidate: () => {} } satisfies Component;
    });
  });
  pi.on("session_shutdown", () => attachWordMap(undefined));
}
