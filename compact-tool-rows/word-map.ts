// The word map's place in pi. It gets pi's screen from a widget that draws nothing, as the scrollbar
// map does, so wordTargets() can place the tagged words on it. It tags the input box's keywords
// (`"keywords": [...]` in pi-tatui.json, `@file`, a leading `/command`) in whatever editor pi draws:
// pi's own or another extension's, found on screen by its shape (word-tags.ts). pi-tatui never sets
// or makes an editor, so pi's editor keeps its prompt history across /reload, /new, /resume and
// /fork, and another extension's factory runs only when that extension asks.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { pluginEnabled, registerPlugin } from "./plugins.ts";
import { settingsObject } from "./settings-picker-format.ts";
import { settingsText } from "./themes.ts";
import { inputWords } from "./word-hints.ts";
import { attachWordMap, tagEditors } from "./word-tags.ts";

export const WORD_MAP_PLUGIN = { name: "wordMap", description: "The word map: /tatui-words, and keywords tagged in the input box" };

/** `"keywords"` from the settings: the strings in it, others dropped. */
function readKeywords(): string[] {
  const value = (settingsObject(settingsText()) ?? {}).keywords;
  return Array.isArray(value) ? value.filter((word): word is string => typeof word === "string") : [];
}

/** Why the input box has no tags, or undefined while it has them. */
export function inputBoxNote(): string | undefined {
  return pluginEnabled(WORD_MAP_PLUGIN.name) ? undefined : `the word map is off ("plugins": { "wordMap": false })`;
}

export function registerWordMap(pi: ExtensionAPI): void {
  registerPlugin(WORD_MAP_PLUGIN);
  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    // Pi gives an extension its screen only through a widget, so this one draws nothing.
    ctx.ui.setWidget("word-map", (tui) => {
      attachWordMap(tui);
      return { render: () => [], invalidate: () => {} } satisfies Component;
    });
    if (!pluginEnabled(WORD_MAP_PLUGIN.name)) return tagEditors(undefined);
    const keywords = readKeywords();
    tagEditors((text, lines) => inputWords(text, lines, keywords));
  });
  pi.on("session_shutdown", () => {
    attachWordMap(undefined);
    tagEditors(undefined);
  });
}
