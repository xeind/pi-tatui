// Colour settings for the tool rows: which colour each theme token is drawn in, in these rows only.
// Pure: no pi imports, so it can be unit tested.

/** A theme token name mapped to another token's name or to a "#rrggbb" value. */
export type ColorSettings = Record<string, string>;

/**
 * The parts of pi-tatui that take colours of their own: every braille wave, the subagent tree, the
 * board above the editor, the subagents' finish lines, and the phase line with its border status.
 */
export const COLOR_SCOPES = ["waves", "tree", "board", "finishLine", "phase"] as const;
export type ColorScope = (typeof COLOR_SCOPES)[number];
/** Each scope's colours, drawn over the top-level ones in that part alone. */
export type ScopedColorSettings = Partial<Record<ColorScope, ColorSettings>>;

const HEX = /^#[0-9a-f]{6}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `entries` without the colours that change nothing: a token mapped to itself, and a token mapped
 * to what `theme` (the same place in the theme's `colors`) already gives it. A token mapped to
 * itself counts as unset, so it never pins a colour over the theme's. Scopes are pruned the same
 * way against the theme's scope; an empty scope is left out. Anything else is kept for the readers
 * to report. Undefined when nothing is left.
 */
function ownEntries(entries: Record<string, unknown>, theme: unknown, scoped: boolean): Record<string, unknown> | undefined {
  const given = isRecord(theme) ? theme : {};
  const own: Record<string, unknown> = {};
  for (const [token, value] of Object.entries(entries)) {
    if (!scoped && COLOR_SCOPES.includes(token as ColorScope) && isRecord(value)) {
      const scope = ownEntries(value, given[token], true);
      if (scope) own[token] = scope;
    } else if (value !== token && value !== given[token]) own[token] = value;
  }
  return Object.keys(own).length ? own : undefined;
}

/**
 * `settings` (pi-tatui.json as an object) with only the colours that differ from what
 * `themeSettings` (the named theme's settings, or {} for pi's theme alone) gives. With nothing
 * left, the `colors` key is left out. A `colors` that is not an object is kept as it was. Keys
 * keep their order.
 */
export function withOwnColors(settings: Record<string, unknown>, themeSettings: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(settings.colors)) return settings;
  const own = ownEntries(settings.colors, themeSettings.colors, false);
  return Object.fromEntries(Object.entries(settings).flatMap(([key, value]) => (key !== "colors" ? [[key, value]] : own ? [[key, own]] : [])));
}

/**
 * Read the scopes of the settings file's `colors`: `{ "colors": { "tree": { "accent": "#7E9CD8" } } }`
 * maps a token in that part alone. parseColorSettings reads the top-level entries and leaves these
 * out. A wrong entry is left out and reported, as there.
 */
export function parseScopedColorSettings(text: string, themeNames: readonly string[]): { scopes: ScopedColorSettings; problems: string[] } {
  const scopes: ScopedColorSettings = {};
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(text) as { colors?: unknown } | null)?.colors;
  } catch {
    return { scopes, problems }; // parseColorSettings reports a file that is not JSON.
  }
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { scopes, problems };
  for (const scope of COLOR_SCOPES) {
    const value: unknown = (entries as Record<string, unknown>)[scope];
    if (value === undefined) continue;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      problems.push(`"${scope}" must be an object of theme tokens`);
      continue;
    }
    const colors: ColorSettings = {};
    for (const [name, color] of Object.entries(value)) {
      if (!themeNames.includes(name)) problems.push(`"${scope}.${name}" is not a theme token`);
      else if (typeof color !== "string" || !(HEX.test(color) || themeNames.includes(color))) problems.push(`"${scope}.${name}" must be a theme token or "#rrggbb"`);
      else colors[name] = color;
    }
    scopes[scope] = colors;
  }
  return { scopes, problems };
}

/**
 * Read the settings file's text: `{ "colors": { "error": "#C34043", "warning": "accent" } }`.
 * An entry that names no known token, or whose value is neither a known token nor "#rrggbb", is
 * left out and reported in `problems`.
 */
export function parseColorSettings(text: string, tokens: readonly string[]): { colors: ColorSettings; problems: string[] } {
  const colors: ColorSettings = {};
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(text) as { colors?: unknown } | null)?.colors;
  } catch {
    return { colors, problems: ["the file is not valid JSON"] };
  }
  if (entries === undefined) return { colors, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { colors, problems: ['"colors" must be an object'] };
  for (const [token, value] of Object.entries(entries)) {
    if (COLOR_SCOPES.includes(token as ColorScope)) continue;
    if (!tokens.includes(token)) problems.push(`"${token}" is not a theme token`);
    else if (typeof value !== "string" || !(HEX.test(value) || tokens.includes(value))) problems.push(`"${token}" must be a theme token or "#rrggbb"`);
    else colors[token] = value;
  }
  return { colors, problems };
}

export const RUNNING_KINDS = ["sweep", "breathe"] as const;
export const OUTPUT_KINDS = ["none", "count", "spark", "both"] as const;
export const FINISH_KINDS = ["quiet", "full"] as const;

export type RowSettings = {
  /** Neighbouring commands share one row. Off by default: the row opens only by a click. */
  groupCommands: boolean;
  /** A running row's text: a bright band that crosses it, or the whole text rising and falling. */
  running: (typeof RUNNING_KINDS)[number];
  /** How a running command shows that it prints: nothing beyond its newest line, a line count, a rate sparkline, or both. */
  output: (typeof OUTPUT_KINDS)[number];
  /**
   * What a row does when its call ends well. Quiet: only the glyph and the words that changed
   * settle from bright. Full: the whole line flashes, a green pass crosses it and a band sits behind it.
   */
  finish: (typeof FINISH_KINDS)[number];
  /** A command's newest output line follows it on the row while it runs, and stays after a long run. */
  tail: boolean;
  /** A finished row of several calls ends in one square for each call, coloured by how long it took. */
  strip: boolean;
  /** A running test command's passes and failures: the two counts, the counts after a bar, or nothing. */
  tests: (typeof TEST_KINDS)[number];
};

export const TEST_KINDS = ["counts", "ribbon", "none"] as const;

export const DEFAULT_ROW_SETTINGS: RowSettings = { groupCommands: false, running: "sweep", output: "none", finish: "quiet", tail: false, strip: false, tests: "counts" };

/** Read `{ "rows": { ... } }` from the settings file's text. A wrong entry keeps its default and is reported. */
export function parseRowSettings(source: string): { rows: RowSettings; problems: string[] } {
  const rows = { ...DEFAULT_ROW_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(source) as { rows?: unknown } | null)?.rows;
  } catch {
    return { rows, problems }; // The colour settings report a file that is not JSON.
  }
  if (entries === undefined) return { rows, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { rows, problems: ['"rows" must be an object'] };
  const choices: Record<string, readonly unknown[]> = { groupCommands: [true, false], running: RUNNING_KINDS, output: OUTPUT_KINDS, finish: FINISH_KINDS, tail: [true, false], strip: [true, false], tests: TEST_KINDS };
  for (const [key, value] of Object.entries(entries)) {
    if (!Object.hasOwn(choices, key)) problems.push(`"rows.${key}" is not a setting`);
    else if (!choices[key].includes(value)) problems.push(`"rows.${key}" must be one of ${choices[key].map((choice) => JSON.stringify(choice)).join(", ")}`);
    else (rows as Record<string, unknown>)[key] = value;
  }
  return { rows, problems };
}
