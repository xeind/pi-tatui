// Plugins: each part of pi-tatui as one named switch. `"plugins": { "<name>": false }` in
// pi-tatui.json (or in a theme) turns a part off from the next /reload. A part that patches pi's
// internals names its patches; turning it off keeps them off as "patches": false does.
// Pure: no pi imports, so node:test can load it.
import type { PatchFeature } from "./pi-patches.ts";
import type { SettingsObject } from "./settings-picker-format.ts";

export type Plugin = { name: string; description: string; patches?: readonly PatchFeature[] };

/** pi-tatui's own plugins, in the order /tatui-setup lists them. */
export const PLUGINS: readonly Plugin[] = [
  { name: "compactRows", description: "Tool calls as one-line rows with a live timer; commands in a box" },
  { name: "subagentTree", description: "A subagents call drawn as a tree of its agents" },
  { name: "board", description: "Live workflows, one line each, above the editor" },
  { name: "finishLine", description: "One line in the transcript as each subagent call ends" },
  { name: "planSteps", description: "The plan tool and its checklist above the editor" },
  { name: "phaseLine", description: "The activity line under the transcript" },
  { name: "titleState", description: "The terminal title shows a spinner while pi works, > on your turn, ! when pi waits on you", patches: ["terminal title"] },
  { name: "codePanel", description: "Code blocks in replies as a tinted panel; copying leaves out its padding", patches: ["code panel", "code copy"] },
  { name: "promptBar", description: "Your messages and queued messages drawn as a bar", patches: ["prompt bar", "queued messages"] },
  { name: "userBashRows", description: "Your ! commands drawn as compact rows", patches: ["user bash rows"] },
  { name: "thinkingLine", description: "Hidden thinking as one line; bold text in replies coloured", patches: ["thinking line"] },
  { name: "compactionLine", description: "A compaction as one line that opens on a click", patches: ["compaction line"] },
  { name: "fullscreenHover", description: "Hover and clicks on rows in pi's full screen", patches: ["fullscreen hover"] },
  { name: "chatAnimations", description: "The show_animation tool and its animations in the chat" },
  { name: "overlays", description: "Layers drawn over pi's whole screen: toasts, confetti, other extensions' notes", patches: ["screen fx"] },
  { name: "toasts", description: "Cards at the top right as a subagent ends or asks, a workflow ends, a slow tool call fails" },
  { name: "confetti", description: "/confetti, thrown over the whole screen" },
  { name: "sessionDashboard", description: "/tatui-session, a dashboard of this session" },
];

const isObject = (value: unknown): value is SettingsObject => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether the settings turn plugin `name` off: `"plugins": { name: false }`. The older
 * `"chatAnimations": false` still turns chatAnimations off.
 */
export function pluginOff(settings: SettingsObject, name: string): boolean {
  if (name === "chatAnimations" && settings.chatAnimations === false) return true;
  return isObject(settings.plugins) && settings.plugins[name] === false;
}

/** The plugin that owns a patch, if one does. */
export function pluginOfPatch(feature: PatchFeature): Plugin | undefined {
  return PLUGINS.find((plugin) => plugin.patches?.includes(feature));
}

/**
 * `settings` with plugin `name` on or off: off is written as false, on removes the key (and an
 * older `"chatAnimations": false`), and an empty block goes.
 */
export function withPlugin(settings: SettingsObject, name: string, on: boolean): SettingsObject {
  const { [name]: _dropped, ...rest } = isObject(settings.plugins) ? settings.plugins : {};
  const plugins = on ? rest : { ...rest, [name]: false };
  const { plugins: _old, ...others } = settings;
  if (on && name === "chatAnimations") delete others.chatAnimations;
  return Object.keys(plugins).length ? { ...others, plugins } : others;
}
