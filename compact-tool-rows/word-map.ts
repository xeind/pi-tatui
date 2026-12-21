// The word map's place in pi. It gets pi's screen from a widget that draws nothing, as the scrollbar
// map does, so wordTargets() can place the tagged words on it. It tags the input box's keywords
// (`"keywords": [...]` in pi-tatui.json, `@file`, a leading `/command`) through pi's public
// ctx.ui.setEditorComponent: its factory makes the editor the current factory would make (another
// extension's, or pi's own CustomEditor) and tags that same object, so the editor keeps its class,
// its keys and its cursor. An editor set after this one is not tagged; inputBoxNote() says so.
import { CustomEditor, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { pluginEnabled, registerPlugin } from "./plugins.ts";
import { settingsObject } from "./settings-picker-format.ts";
import { settingsText } from "./themes.ts";
import { inputWords } from "./word-hints.ts";
import { attachWordMap, tagWords } from "./word-tags.ts";

export const WORD_MAP_PLUGIN = { name: "wordMap", description: "The word map: /tatui-words, and keywords tagged in the input box" };

type EditorFactory = NonNullable<ReturnType<ExtensionUIContext["getEditorComponent"]>>;
/** On a factory this module made: the factory it wraps, or null for pi's own editor. */
const WRAPS = Symbol.for("pi-tatui.word-map.wraps");
type Wrapping = EditorFactory & { [WRAPS]?: EditorFactory | null };

/** The keywords pi-tatui.json lists, read at session start. */
let keywords: readonly string[] = [];
let ui: ExtensionUIContext | undefined;

/** `"keywords"` from the settings: the strings in it, others dropped. */
function readKeywords(): string[] {
  const value = (settingsObject(settingsText()) ?? {}).keywords;
  return Array.isArray(value) ? value.filter((word): word is string => typeof word === "string") : [];
}

/**
 * A factory that makes the editor `base` makes (pi's own when there is none) and tags it. A factory
 * of ours found as the current one is unwrapped first, so a /reload does not wrap twice.
 */
export function wordMapEditor(current: EditorFactory | undefined): EditorFactory {
  const base = current && WRAPS in current ? ((current as Wrapping)[WRAPS] ?? undefined) : current;
  const factory: Wrapping = (tui, theme, keybindings) => {
    // pi's own editor shows the working status on its border; a replacement of it does the same.
    const editor = base ? base(tui, theme, keybindings) : new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
    tagWords(editor, "input box", (lines) => inputWords(editor.getText(), lines, keywords));
    return editor;
  };
  factory[WRAPS] = base ?? null;
  return factory;
}

/** Why the input box has no tags, or undefined while it has them. */
export function inputBoxNote(): string | undefined {
  if (!pluginEnabled(WORD_MAP_PLUGIN.name)) return `the word map is off ("plugins": { "wordMap": false })`;
  const current = ui?.getEditorComponent() as Wrapping | undefined;
  if (!current || !(WRAPS in current)) return "another extension set its editor after pi-tatui's; it is not tagged";
  return undefined;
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
    // A UI without editors to set (another mode's, a check's stand-in) has no input box to tag.
    if (!pluginEnabled(WORD_MAP_PLUGIN.name) || typeof ctx.ui.setEditorComponent !== "function") return;
    ui = ctx.ui;
    keywords = readKeywords();
    ctx.ui.setEditorComponent(wordMapEditor(ctx.ui.getEditorComponent()));
  });
  pi.on("session_shutdown", () => {
    attachWordMap(undefined);
    ui = undefined;
  });
}
