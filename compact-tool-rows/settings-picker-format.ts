// What /tatui offers: each setting in pi-tatui.json that takes one of a few values, its choices
// and its default. Pure: no pi imports, so node:test can load it.
import { DEFAULT_ROW_SETTINGS, FINISH_KINDS, OUTPUT_KINDS, RUNNING_KINDS, TEST_KINDS } from "./color-settings-format.ts";
import { DEFAULT_PHASE_SETTINGS, PHASE_STYLES } from "./phase-format.ts";
import { DEFAULT_PLAN_SETTINGS, LIST_KINDS, PROGRESS_KINDS } from "./plan-format.ts";
import { DEFAULT_RARE_SETTINGS, RETRY_STYLES } from "./rare-format.ts";
import { ASKING_KINDS, DEFAULT_TREE_SETTINGS, FOLDED_KINDS, GLYPH_KINDS, HEARTBEAT_KINDS } from "./subagent-format.ts";
import { DEFAULT_TIMER_SETTINGS, GAUGE_KINDS, HEAT_KINDS, NUMBER_KINDS } from "./time-format.ts";

export type SettingValue = string | boolean;
export type SettingsObject = Record<string, unknown>;

/**
 * One setting: `section.key` in the file, or a top-level `key` without a section. `afterReload`
 * marks a setting that pi-tatui reads only when it loads, so a change shows after /reload.
 */
export type SettingSpec = { section?: string; key: string; choices: readonly SettingValue[]; fallback: SettingValue; afterReload?: boolean };

const BOTH = [false, true] as const;
const section = <T extends Record<string, SettingValue>>(name: string, defaults: T, choices: { [K in keyof T]: readonly SettingValue[] }): SettingSpec[] =>
  Object.entries(choices).map(([key, values]) => ({ section: name, key, choices: values, fallback: defaults[key] }));

export const PICKER_SETTINGS: readonly SettingSpec[] = [
  { key: "patches", choices: [true, false], fallback: true, afterReload: true },
  ...section("rows", DEFAULT_ROW_SETTINGS, {
    running: RUNNING_KINDS,
    finish: FINISH_KINDS,
    output: OUTPUT_KINDS,
    tests: TEST_KINDS,
    tail: BOTH,
    strip: BOTH,
    groupCommands: BOTH,
  }),
  ...section("timer", DEFAULT_TIMER_SETTINGS, { heat: HEAT_KINDS, timeoutGauge: GAUGE_KINDS, timeoutNumber: NUMBER_KINDS, usualDuration: BOTH }),
  ...section("phase", DEFAULT_PHASE_SETTINGS, { style: PHASE_STYLES }),
  ...section("plan", DEFAULT_PLAN_SETTINGS, { progress: PROGRESS_KINDS, list: LIST_KINDS, header: BOTH, window: BOTH }),
  ...section("tree", DEFAULT_TREE_SETTINGS, { glyph: GLYPH_KINDS, heartbeat: HEARTBEAT_KINDS, foldedHeader: FOLDED_KINDS, asking: ASKING_KINDS, foldFinished: BOTH }),
  ...section("rare", DEFAULT_RARE_SETTINGS, { retry: RETRY_STYLES }).map((spec) => ({ ...spec, afterReload: true })),
];

/** The setting's name as the README writes it: "rows.running", or "patches". */
export function settingName(spec: SettingSpec): string {
  return spec.section ? `${spec.section}.${spec.key}` : spec.key;
}

/** The settings file's text as an object: {} when there is no file, undefined when the text is not a JSON object. */
export function settingsObject(text: string | undefined): SettingsObject | undefined {
  if (text === undefined) return {};
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as SettingsObject) : undefined;
  } catch {
    return undefined;
  }
}

const sectionOf = (object: SettingsObject, name: string): SettingsObject | undefined => {
  const value = object[name];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as SettingsObject) : undefined;
};

/** The setting's value in `object`: the one written there when it is one of the choices, else the default, as pi-tatui reads it. */
export function valueOf(object: SettingsObject, spec: SettingSpec): SettingValue {
  const value = spec.section ? sectionOf(object, spec.section)?.[spec.key] : object[spec.key];
  return spec.choices.includes(value as SettingValue) ? (value as SettingValue) : spec.fallback;
}

/** `object` with one setting set to `value`; every other key, known or not, kept as it was. */
export function withValue(object: SettingsObject, spec: SettingSpec, value: SettingValue): SettingsObject {
  if (!spec.section) return { ...object, [spec.key]: value };
  return { ...object, [spec.section]: { ...(sectionOf(object, spec.section) ?? {}), [spec.key]: value } };
}

/** The choice `step` places along from the current one, wrapping at either end. */
export function stepValue(object: SettingsObject, spec: SettingSpec, step: number): SettingValue {
  const at = spec.choices.indexOf(valueOf(object, spec));
  return spec.choices[(at + step + spec.choices.length * 2) % spec.choices.length];
}
