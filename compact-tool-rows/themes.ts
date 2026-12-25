// Where themes live and the settings text every reader of pi-tatui.json reads: the file drawn over
// the theme it names. Built-in themes ship in the package's themes/ folder; a user's own go in
// <agent dir>/tatui/themes/<name>.json, and one there with a built-in's name takes its place.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { LEGACY_SETTINGS_FILE, SETTINGS_FILE, readPath } from "./settings-path.ts";
import { type SettingsObject, settingsObject } from "./settings-picker-format.ts";
import { type ThemeEntry, parseTheme, themedSettings } from "./theme-format.ts";

const BUILT_IN_DIR = fileURLToPath(new URL("../themes/", import.meta.url));

/** The folder of the user's own themes. */
export function userThemeDir(): string {
  return join(getAgentDir(), "tatui", "themes");
}

/**
 * pi-tatui's settings file to read: pi-tatui.json, or compact-tool-rows.json while only that exists.
 * Looked up at each read, so a file written during the session counts from the next read.
 */
export function settingsPath(): string {
  return readPath(getAgentDir(), SETTINGS_FILE, LEGACY_SETTINGS_FILE, existsSync);
}

function readThemes(dir: string, source: ThemeEntry["source"]): ThemeEntry[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((file) => file.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return files.map((file) => {
    const name = file.slice(0, -".json".length);
    let text: string;
    try {
      text = readFileSync(join(dir, file), "utf8");
    } catch (error) {
      return { name, description: "", source, settings: {}, problems: [`the file cannot be read: ${(error as Error).message}`] };
    }
    return parseTheme(name, text, source);
  });
}

/** Every theme, built-in ones first, each name once: a user's theme replaces the built-in of its name. */
export function listThemes(): ThemeEntry[] {
  const user = readThemes(userThemeDir(), "user");
  const builtIn = readThemes(BUILT_IN_DIR, "built-in").filter((theme) => !user.some((own) => own.name === theme.name));
  return [...builtIn, ...user];
}

export function findTheme(name: string): ThemeEntry | undefined {
  return listThemes().find((theme) => theme.name === name);
}

/** The settings file's own text, or undefined when there is none. */
export function settingsFileText(): string | undefined {
  const path = settingsPath();
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** The settings in force, as JSON text: the settings file over its theme. Undefined when there is no file. */
export function settingsText(): string | undefined {
  const text = settingsFileText();
  return text === undefined ? undefined : themedSettings(text, findTheme).text;
}

/** `object`, settings as the file holds them, drawn over the theme it names: what the session draws with. */
export function themedObject(object: SettingsObject): SettingsObject {
  return settingsObject(themedSettings(JSON.stringify(object), findTheme).text) ?? object;
}

/** /tatui-status's line on the theme: its name, or what is wrong with it. */
export function themeStatusLine(): string {
  const text = settingsFileText();
  if (text === undefined) return "theme: none";
  const { theme, problems } = themedSettings(text, findTheme);
  return `theme: ${theme ?? "none"}${problems.length ? ` (${problems.join("; ")})` : ""}`;
}
