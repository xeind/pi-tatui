// /tatui-setup's choices and the settings file they make. Pure but for the schema's typebox/compile
// (through theme-format): no pi imports, so node:test can load it.
import { MOTIONS, type Motion } from "../tui-bridge/frame-clock.ts";
import { DEFAULT_LOADER_PACK, DEFAULT_LOADER_STYLE, LOADER_PACKS, LOADER_STYLES, type LoaderPack, type LoaderStyle } from "./matrix-loader-format.ts";
import { DEFAULT_MOTION } from "./motion-format.ts";
import { pluginOff } from "./plugin-format.ts";
import type { SettingsObject } from "./settings-picker-format.ts";
import { mergeSettings } from "./theme-format.ts";

export const WIZARD_STEPS = ["theme", "motion", "loaders", "plugins", "save"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** What the wizard has picked: a theme by name, a motion, a loader style and pack, and the plugins turned off. */
export type WizardChoices = { theme: string; motion: Motion; loaders: LoaderStyle; pack: LoaderPack; off: readonly string[] };

export const MOTION_NOTES: Record<Motion, string> = {
  full: "sweeps, waves and spinners move",
  reduced: "no sweeps or waves; timers tick once a second",
  off: "nothing moves; every view draws its still frame",
};

export const LOADER_NOTES: Record<LoaderStyle, string> = {
  matrix: "a dot-matrix loader picked by what the agent or the call does",
  wave: "the braille waves",
};

export const PACK_NOTES: Record<LoaderPack, string> = {
  semantic: "a loader for each job: reading, editing, tests, git …",
  generative: "one seeded field per agent, whatever it does",
  calm: "the slowest fields, at half speed",
};

const isObject = (value: unknown): value is SettingsObject => typeof value === "object" && value !== null && !Array.isArray(value);
const motionOf = (settings: SettingsObject): Motion => (MOTIONS.includes(settings.motion as Motion) ? (settings.motion as Motion) : DEFAULT_MOTION);
const loadersOf = (settings: SettingsObject): LoaderStyle => (LOADER_STYLES.includes(settings.loaders as LoaderStyle) ? (settings.loaders as LoaderStyle) : DEFAULT_LOADER_STYLE);
const packOf = (settings: SettingsObject): LoaderPack => (LOADER_PACKS.includes(settings.loaderPack as LoaderPack) ? (settings.loaderPack as LoaderPack) : DEFAULT_LOADER_PACK);

/**
 * The choices the wizard opens with: the file's theme (or `fallback` when it names none, or one
 * not in `themes`), and the motion, loaders, pack and plugins the file and that theme give together.
 */
export function initialChoices(file: SettingsObject, themes: ReadonlyMap<string, SettingsObject>, plugins: readonly string[], fallback: string): WizardChoices {
  const theme = typeof file.theme === "string" && themes.has(file.theme) ? file.theme : fallback;
  const inForce = mergeSettings(themes.get(theme) ?? {}, file);
  return { theme, motion: motionOf(inForce), loaders: loadersOf(inForce), pack: packOf(inForce), off: plugins.filter((name) => pluginOff(inForce, name)) };
}

/**
 * The choices once the cursor lands on theme `theme`: that theme's motion, loaders and pack, as their
 * steps come after it, and the plugins the file and the theme turn off together.
 */
export function themeChoices(file: SettingsObject, theme: string, themeSettings: SettingsObject, plugins: readonly string[]): WizardChoices {
  const { motion: _motion, loaders: _loaders, loaderPack: _pack, ...rest } = file;
  const inForce = mergeSettings(themeSettings, rest);
  return { theme, motion: motionOf(inForce), loaders: loadersOf(inForce), pack: packOf(inForce), off: plugins.filter((name) => pluginOff(inForce, name)) };
}

/**
 * pi-tatui.json after the wizard: `file` with `$schema`, the theme, and each choice written only
 * where it differs from what the theme gives, so a later theme switch still changes it. Every
 * other key is kept as it was.
 */
export function wizardSettings(file: SettingsObject, choices: WizardChoices, themeSettings: SettingsObject, plugins: readonly string[], schema: string): SettingsObject {
  const { $schema: _schema, theme: _theme, motion: _motion, loaders: _loaders, loaderPack: _pack, plugins: oldPlugins, ...rest } = file;
  const next: SettingsObject = { $schema: schema, theme: choices.theme, ...rest };
  if (choices.motion !== motionOf(themeSettings)) next.motion = choices.motion;
  if (choices.loaders !== loadersOf(themeSettings)) next.loaders = choices.loaders;
  if (choices.pack !== packOf(themeSettings)) next.loaderPack = choices.pack;
  const block: SettingsObject = isObject(oldPlugins) ? { ...oldPlugins } : {};
  for (const name of plugins) {
    const on = !choices.off.includes(name);
    if (on === !pluginOff(themeSettings, name)) delete block[name];
    else block[name] = on;
  }
  if (!choices.off.includes("chatAnimations")) delete next.chatAnimations;
  if (Object.keys(block).length) next.plugins = block;
  return next;
}
