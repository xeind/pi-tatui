// Where pi-tatui keeps its files in pi's agent folder. Pure: no pi or Node imports, so node:test
// can load it. pi-tatui was pi-display, whose files were compact-tool-rows*.json; an existing
// user keeps those until pi-tatui writes the new file.

/** The settings file: colours, rows, timer, tree, plan, phase, rare states, patches. */
export const SETTINGS_FILE = "pi-tatui.json";
export const LEGACY_SETTINGS_FILE = "compact-tool-rows.json";
/** How long each command took in earlier runs. */
export const DURATIONS_FILE = "pi-tatui-durations.json";
export const LEGACY_DURATIONS_FILE = "compact-tool-rows-durations.json";

/**
 * The path to read in `dir`: `name` when it exists, else `legacy` when that exists, else `name`.
 * Writes always go to `name`, so the first write moves a user onto the new file.
 */
export function readPath(dir: string, name: string, legacy: string, exists: (path: string) => boolean): string {
  const path = `${dir}/${name}`;
  if (exists(path)) return path;
  const old = `${dir}/${legacy}`;
  return exists(old) ? old : path;
}
