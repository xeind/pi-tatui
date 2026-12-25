// Write pi-tatui.schema.json from SETTINGS_SCHEMA. Run after a setting or its choices change;
// check_settings_schema.ts fails while the file differs.
// Usage, from this folder: node --import ./register.mjs write_settings_schema.ts
import { realpathSync, writeFileSync } from "node:fs";
import { SETTINGS_SCHEMA } from "../../compact-tool-rows/settings-schema.ts";

export const SCHEMA_FILE = new URL("../../pi-tatui.schema.json", import.meta.url);
export const schemaText = (): string => `${JSON.stringify(SETTINGS_SCHEMA, null, 2)}\n`;

if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) {
  writeFileSync(SCHEMA_FILE, schemaText());
  console.log(`wrote ${SCHEMA_FILE.pathname}`);
}
