// Which plugins are on, read from the settings in force (pi-tatui.json over its theme), and the
// plugins other extensions add. Each part reads its switch when pi-tatui loads, so a change shows
// after /reload.
import { PLUGINS, type Plugin, pluginOff } from "./plugin-format.ts";
import { settingsObject } from "./settings-picker-format.ts";
import { settingsText } from "./themes.ts";

/** On globalThis: pi loads each extension with its own copy of this module, and all share one list. */
const REGISTRY = Symbol.for("pi-tatui.plugins");
const registered: Map<string, Plugin> = ((globalThis as Record<symbol, Map<string, Plugin> | undefined>)[REGISTRY] ??= new Map());

/**
 * Add an extension's part to the plugin list /tatui-setup shows, by a name and a one-line
 * description. The extension asks `pluginEnabled(name)` when it loads and draws nothing when it is off.
 */
export function registerPlugin(plugin: { name: string; description: string }): void {
  if (PLUGINS.some((own) => own.name === plugin.name)) return;
  registered.set(plugin.name, { name: plugin.name, description: plugin.description });
}

/** pi-tatui's own plugins, then those extensions added. */
export function listPlugins(): Plugin[] {
  return [...PLUGINS, ...registered.values()];
}

/** Whether plugin `name` is on in the settings in force. */
export function pluginEnabled(name: string): boolean {
  return !pluginOff(settingsObject(settingsText()) ?? {}, name);
}
