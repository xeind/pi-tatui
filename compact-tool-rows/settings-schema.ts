// The JSON schema of pi-tatui.json, built from the choices /tatui offers, and what is wrong with a
// settings file by it. `pi-tatui.schema.json` in the package root is this schema, written by
// tests/harness/write_settings_schema.ts. Pure but for typebox/compile, which pi maps for extensions.
import { Compile } from "typebox/compile";
import { COLOR_SCOPES, type ColorScope } from "./color-settings-format.ts";
import { PICKER_SETTINGS, settingName, type SettingSpec } from "./settings-picker-format.ts";
import { PLUGINS } from "./plugin-format.ts";
import { TOAST_EVENTS } from "./toast-format.ts";

/** The names of pi's theme colours, as pi 1.10 lists them in THEME_TOKENS. check_settings_schema compares the two. */
export const THEME_COLOR_NAMES = [
  "accent", "border", "borderAccent", "borderMuted", "success", "error", "warning", "muted", "dim", "text", "thinkingText",
  "scrollbarTrack", "scrollbarThumb", "selectedBg", "searchMatchBg", "searchMatchText", "userMessageBg", "userMessageText",
  "customMessageBg", "customMessageText", "customMessageLabel", "toolPendingBg", "toolSuccessBg", "toolErrorBg", "toolTitle",
  "toolOutput", "mdHeading", "mdLink", "mdLinkUrl", "mdCode", "mdCodeBlock", "mdCodeBlockBorder", "mdQuote", "mdQuoteBorder",
  "mdHr", "mdListBullet", "toolDiffAdded", "toolDiffRemoved", "toolDiffContext", "syntaxComment", "syntaxKeyword",
  "syntaxFunction", "syntaxVariable", "syntaxString", "syntaxNumber", "syntaxType", "syntaxOperator", "syntaxPunctuation",
  "thinkingOff", "thinkingMinimal", "thinkingLow", "thinkingMedium", "thinkingHigh", "thinkingXhigh", "thinkingMax", "bashMode",
] as const;

type Schema = Record<string, unknown>;

const DESCRIPTIONS: Record<string, string> = {
  patches: "false switches off the patches of pi's internals, as PI_TATUI_SAFE=1 does. Read after /reload.",
  motion: "How much the screen may move: full, reduced (no sweeps or waves) or off.",
  holdWhenHidden:
    "When the terminal loses focus, timers step once a second and nothing glides; while a pi overlay covers the whole transcript, nothing moves but pi-tatui's layers above it. Needs pi's full screen and the patches.",
  loaders: "What marks a working agent and a running row: a braille dot-matrix loader by what it does (matrix), or a wave.",
  loaderPack:
    'Which loaders "loaders": "matrix" draws: one for each job (semantic), seeded fields only, one per agent (generative), or the slowest fields at half speed (calm).',
  "rows.running": "A running row's text: a bright band crosses it (sweep), or it rises and falls (breathe).",
  "rows.finish": "What a row does when its call ends well: only the changed words settle (quiet), or the line flashes (full).",
  "rows.output": "How a running command shows that it prints: nothing, a line count, a rate sparkline, or both.",
  "rows.tests": "A running test command's passes and failures: two counts, counts after a bar, or nothing.",
  "rows.tail": "A command's newest output line follows it on the row while it runs.",
  "rows.strip": "A finished row of several calls ends in one square per call, coloured by how long it took.",
  "rows.groupCommands": "Neighbouring commands share one row.",
  "timer.heat": "The running timer's colour: two steps at 10 s and 30 s, or a smooth warm-up.",
  "timer.timeoutGauge": "The gauge beside the timer of a call that has a timeout.",
  "timer.timeoutNumber": "The number shown for a call that has a timeout: 42s/2m, or the time left.",
  "timer.usualDuration": "Show a bar with a mark at the command's usual duration.",
  "phase.style": "The activity line under the transcript; off gives pi its own spinner back.",
  "plan.progress": "The plan's progress strip.",
  "plan.list": "The plan's steps: on one line, or one step to a row.",
  "plan.header": "Show the plan's header row.",
  "plan.window": "A long plan shows a window of steps even in a tall pane.",
  "tree.glyph": "A working agent's marker: a four-cell wave, or a one-cell spinner.",
  "tree.heartbeat": "A working agent's activity beside its text: one cell, a six-cell tide, or nothing.",
  "tree.foldedHeader": "A folded tree's header: a glyph per agent, a count per state, or half-block cells.",
  "tree.asking": "An agent that asks: a pill with the question under it, or the question on its row.",
  "tree.foldFinished": "While other agents run, the finished ones share one row.",
  "rare.retry": "A retry: one row, or one slot per attempt. Read after /reload.",
};

const choiceSchema = (spec: SettingSpec): Schema => ({
  description: DESCRIPTIONS[settingName(spec)],
  enum: [...spec.choices],
  default: spec.fallback,
});

const DEFINITIONS: Schema = {
  hex: { title: '"#rrggbb"', type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
  themeColor: { title: "a theme token", enum: [...THEME_COLOR_NAMES] },
  color: { title: 'a theme token or "#rrggbb"', anyOf: [{ $ref: "#/definitions/themeColor" }, { $ref: "#/definitions/hex" }] },
  palette: { title: "a palette colour from 0 to 15", type: "integer", minimum: 0, maximum: 15 },
  colors: {
    title: "an object of theme tokens",
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(THEME_COLOR_NAMES.map((name) => [name, { $ref: "#/definitions/color" }])),
  },
};

const SCOPE_DESCRIPTIONS: Record<ColorScope, string> = {
  waves: "Every braille wave: running rows and the tree's agents (accent), the border status (mdLink, the thinking levels, muted), the waiting mark (warning).",
  tree: "The subagent tree under a subagents call.",
  board: "The board of live workflows above the editor.",
  finishLine: "The line each subagent call leaves in the transcript when it ends.",
  phase: "The phase line under the transcript and the working status on the editor's border.",
};

function buildSchema(): Schema {
  const properties: Record<string, Schema> = {
    $schema: { type: "string" },
    theme: {
      description: "The theme drawn under these settings: a built-in one, or <name>.json in the agent folder's tatui/themes. A setting written here wins over the theme's.",
      type: "string",
    },
    plugins: {
      description: "Each part of pi-tatui by name; false turns it off from the next /reload. Other extensions may add their own names.",
      type: "object",
      properties: Object.fromEntries(PLUGINS.map((plugin) => [plugin.name, { description: plugin.description, type: "boolean", default: true }])),
      additionalProperties: { type: "boolean" },
    },
    chatAnimations: { description: "false removes the show_animation tool.", type: "boolean", default: true },
    keywords: {
      description: "Words the word map tags in the input box when they stand alone, besides @file and a leading /command. Read at session start.",
      title: "a list of words",
      type: "array",
      items: { type: "string" },
    },
    toasts: {
      description: "Which events raise a toast while the toasts plugin is on; false turns one off from the next /reload.",
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(Object.entries(TOAST_EVENTS).map(([event, description]) => [event, { description, type: "boolean", default: true }])),
    },
    colors: {
      description: 'A theme token mapped to another token or to "#rrggbb" wherever pi-tatui draws; under a part\'s name, in that part alone.',
      type: "object",
      additionalProperties: false,
      properties: {
        ...Object.fromEntries(THEME_COLOR_NAMES.map((name) => [name, { $ref: "#/definitions/color" }])),
        ...Object.fromEntries(COLOR_SCOPES.map((scope) => [scope, { description: SCOPE_DESCRIPTIONS[scope], $ref: "#/definitions/colors" }])),
      },
    },
    reply: {
      type: "object",
      additionalProperties: false,
      properties: {
        bold: { description: "What bold text in a reply is drawn in.", anyOf: [{ $ref: "#/definitions/themeColor" }, { $ref: "#/definitions/palette" }] },
      },
    },
  };
  for (const spec of PICKER_SETTINGS) {
    if (!spec.section) {
      properties[spec.key] = choiceSchema(spec);
      continue;
    }
    const section = (properties[spec.section] ??= { type: "object", additionalProperties: false, properties: {} });
    (section.properties as Record<string, Schema>)[spec.key] = choiceSchema(spec);
  }
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    title: "pi-tatui.json",
    description: "pi-tatui's settings. Every key is optional; /tatui writes most of them.",
    type: "object",
    additionalProperties: false,
    properties,
    definitions: DEFINITIONS,
  };
}

export const SETTINGS_SCHEMA: Schema = buildSchema();

const validator = Compile(SETTINGS_SCHEMA);

/** "rows.running" from the JSON pointer "/rows/running". */
const dotted = (pointer: string): string => pointer.split("/").slice(1).join(".");

/** `node`, or the definition its `$ref` ("#/definitions/name") names. */
const resolved = (node: Schema): Schema =>
  typeof node.$ref === "string" ? ((SETTINGS_SCHEMA.definitions as Record<string, Schema>)[node.$ref.split("/").pop()!] ?? node) : node;

/** The schema node that describes the value at a JSON pointer such as "/rows/running" or "/keywords/0". */
function schemaAt(pointer: string): Schema {
  let node = SETTINGS_SCHEMA;
  for (const part of pointer.split("/").slice(1)) {
    const child = (node.properties as Record<string, Schema> | undefined)?.[part] ?? node.items ?? node.additionalProperties;
    // typebox leaves a "/" in a name unescaped: the parts after the first belong to the same value.
    if (!child) break;
    node = resolved(child as Schema);
  }
  return node;
}

/** What a schema node takes, in words: `one of "a", "b"`, `true or false`, `a theme token or "#rrggbb"`. */
function expected(node: Schema): string {
  if (typeof node.title === "string") return node.title;
  if (Array.isArray(node.anyOf)) return node.anyOf.map((branch) => expected(resolved(branch as Schema))).join(" or ");
  if (Array.isArray(node.enum)) {
    return node.enum.every((v) => typeof v === "boolean") ? "true or false" : `one of ${node.enum.map((v) => JSON.stringify(v)).join(", ")}`;
  }
  return node.type === "object" ? "an object" : `a ${node.type}`;
}

/**
 * What is wrong with the settings file's text by the schema, one phrase per key: `unknown "rows.runing"`,
 * `"rows.tail" must be true or false`. Empty when the file is fine.
 */
export function settingsProblems(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return ["the file is not valid JSON"];
  }
  const errors = validator.Errors(value);
  const problems = new Map<string, string>();
  for (const error of errors) {
    if (error.keyword !== "additionalProperties" || schemaAt(error.instancePath).additionalProperties) continue;
    for (const name of (error.params as { additionalProperties: string[] }).additionalProperties) {
      const key = [dotted(error.instancePath), name].filter(Boolean).join(".");
      problems.set(key, `unknown "${key}"`);
    }
  }
  // A wrong value: say what its key takes. An unknown key's own value raises a "boolean" error, already named above.
  for (const error of errors) {
    if (error.keyword === "additionalProperties" || error.keyword === "boolean") continue;
    const key = dotted(error.instancePath);
    if (!problems.has(key)) problems.set(key, key ? `"${key}" must be ${expected(schemaAt(error.instancePath))}` : "the file must be a JSON object");
  }
  return [...problems.values()];
}
