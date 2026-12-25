import { existsSync, realpathSync, renameSync, writeFileSync } from "node:fs";

/** Replace the file at `path` in one step, so no reader sees half of it. A link stays, and the file it leads to is replaced. */
export function replaceFile(path: string, text: string): void {
  const file = existsSync(path) ? realpathSync(path) : path;
  const partial = `${file}.${process.pid}.partial`;
  writeFileSync(partial, text);
  renameSync(partial, file);
}
