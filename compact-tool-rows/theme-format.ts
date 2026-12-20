// Themes: a JSON file that holds a name, a description and any part of pi-tatui.json's settings.
// `"theme": "<name>"` in pi-tatui.json draws with that theme's settings under the file's own, so a
// setting written in pi-tatui.json wins. Pure but for the schema's typebox/compile.
import { settingsProblems } from "./settings-schema.ts";
import { type SettingsObject, settingsObject } from "./settings-picker-format.ts";

/** A theme as pi-tatui reads it: the file's name, where it came from, its settings and what is wrong with it. */
export type ThemeEntry = {
  name: string;
  description: string;
  source: "built-in" | "user";
  settings: SettingsObject;
  problems: string[];
};

/** Keys a theme file holds that are not settings. */
const OWN_KEYS = ["name", "description"];
/**
 * Keys a theme may set that the settings schema does not know yet: passed through unchecked.
 * `loaders` arrives with the loader settings of another branch.
 */
const PASSED_KEYS = ["loaders"];

const isObject = (value: unknown): value is SettingsObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** `over` drawn on `base`: objects merge key by key at every depth, and any other value in `over` wins. */
export function mergeSettings(base: SettingsObject, over: SettingsObject): SettingsObject {
  const merged: SettingsObject = { ...base };
  for (const [key, value] of Object.entries(over)) merged[key] = isObject(value) && isObject(merged[key]) ? mergeSettings(merged[key] as SettingsObject, value) : value;
  return merged;
}

/** The theme file `fileName` (without ".json") read from `text`: its settings and what is wrong with it by the settings schema. */
export function parseTheme(fileName: string, text: string, source: ThemeEntry["source"]): ThemeEntry {
  const object = settingsObject(text);
  if (!object) return { name: fileName, description: "", source, settings: {}, problems: ["the file is not a JSON object"] };
  const problems: string[] = [];
  if (object.name !== fileName) problems.push(`"name" must be "${fileName}", the file's name`);
  if (typeof object.description !== "string") problems.push(`"description" must be a string`);
  const settings = Object.fromEntries(Object.entries(object).filter(([key]) => !OWN_KEYS.includes(key) && key !== "$schema"));
  if ("theme" in settings) problems.push(`a theme cannot name another theme`);
  const checked = Object.fromEntries(Object.entries(settings).filter(([key]) => !PASSED_KEYS.includes(key) && key !== "theme"));
  problems.push(...settingsProblems(JSON.stringify(checked)));
  return { name: fileName, description: typeof object.description === "string" ? object.description : "", source, settings, problems };
}

/**
 * The settings in force: pi-tatui.json's text drawn over the theme it names. The text comes back
 * as it was when it names no theme, names one `find` does not know, or is not a JSON object, so
 * each reader reports its own faults as before.
 */
export function themedSettings(text: string, find: (name: string) => ThemeEntry | undefined): { text: string; theme: string | undefined; problems: string[] } {
  const object = settingsObject(text);
  const name = object?.theme;
  if (name === undefined) return { text, theme: undefined, problems: [] };
  if (typeof name !== "string") return { text, theme: undefined, problems: [`"theme" must be a theme's name`] };
  const theme = find(name);
  if (!theme) return { text, theme: undefined, problems: [`unknown theme "${name}", ignored`] };
  return { text: JSON.stringify(mergeSettings(theme.settings, object!)), theme: name, problems: theme.problems.map((problem) => `theme "${name}": ${problem}`) };
}
