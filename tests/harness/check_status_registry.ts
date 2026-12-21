// pi-tatui's extensions loaded as pi loads them: through pi's own loader, where each extension gets
// its own copy of every module it imports (jiti with moduleCache off). The patch registry must still be
// one: after a session starts, /tatui-status (in the rows extension) lists every patch, including those
// installed by user-message-bar.ts and rare-states.ts, as held; and a patch that falls back in another
// extension's copy reaches the session's notices.
// Usage, from this folder: node --import ./register.mjs check_status_registry.ts
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";
import { PI_THEME } from "./pi-release.mjs";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { pi: { extensions: string[] } };
const paths = manifest.pi.extensions.map((path) => join(PACKAGE, path));
// Empty folders, so pi discovers nothing but these four.
const cwd = mkdtempSync(join(tmpdir(), "status-registry-cwd-"));
const agentDir = mkdtempSync(join(tmpdir(), "status-registry-agent-"));
const failures: string[] = [];

const { extensions, errors } = await discoverAndLoadExtensions(paths, cwd, agentDir);
for (const error of errors) failures.push(`load: ${error.path}: ${error.error}`);
const notices: string[] = [];
const ui = {
  theme,
  notify: (message: string) => notices.push(message),
  setWidget: (_key: string, factory?: (tui: object, theme: unknown) => unknown) => factory?.({ mode: "fullscreen", requestRender: () => {} }, theme),
  onTerminalInput: () => () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setStatus: () => {},
  setTitle: () => {},
};
const ctx = { hasUI: true, ui, cwd, sessionManager: { getBranch: () => [], getSessionName: () => undefined }, thinkingLevel: "medium" };
for (const extension of extensions) for (const handler of extension.handlers.get("session_start") ?? []) await handler({ type: "session_start" }, ctx as never);

const command = extensions.map((extension) => extension.commands.get("tatui-status")).find(Boolean);
if (!command) failures.push("no /tatui-status among the loaded extensions");
notices.length = 0;
await command?.handler("", ctx as never);
const status = notices.join("\n");
// The patch rows are the indented rows under the "pi-tatui patches of pi …:" heading, up to the next
// unindented line (the tui line); the terminal's rows sit under their own "terminal:" heading.
const all = status.split("\n");
const heading = all.findIndex((line) => line.startsWith("pi-tatui patches of pi "));
if (heading < 0) failures.push(`/tatui-status has no "pi-tatui patches of pi" heading: ${JSON.stringify(status)}`);
const after = all.slice(heading + 1);
const end = after.findIndex((line) => !/^ {2}\S/.test(line));
const lines = heading < 0 ? [] : after.slice(0, end < 0 ? after.length : end);
const notHeld = lines.filter((line) => !/ held$/.test(line));
if (lines.length < 8) failures.push(`/tatui-status lists ${lines.length} patches: ${JSON.stringify(status)}`);
for (const line of notHeld) failures.push(`/tatui-status: ${line.trim()}`);

for (const extension of extensions) for (const handler of extension.handlers.get("session_shutdown") ?? []) await handler({ type: "session_shutdown" }, ctx as never);

// A patch that falls back in rare-states.ts's copy: its notice must reach the session, though the
// notices are wired up by the rows extension's copy. pi's own classes are shared (Node's module cache).
const { CompactionSummaryMessageComponent } = await import("@earendil-works/pi-coding-agent");
const compaction: object = CompactionSummaryMessageComponent.prototype;
const setExpanded: unknown = Reflect.get(compaction, "setExpanded");
Reflect.deleteProperty(compaction, "setExpanded");
const again = await discoverAndLoadExtensions(paths, cwd, agentDir);
notices.length = 0;
for (const extension of again.extensions) for (const handler of extension.handlers.get("session_start") ?? []) await handler({ type: "session_start" }, ctx as never);
await new Promise((done) => setTimeout(done, 0));
const fellBack = notices.filter((notice) => notice.includes("compaction line") && notice.includes("setExpanded"));
if (fellBack.length !== 1) failures.push(`the compaction line's notice from rare-states.ts: ${JSON.stringify(notices)}`);
for (const extension of again.extensions) for (const handler of extension.handlers.get("session_shutdown") ?? []) await handler({ type: "session_shutdown" }, ctx as never);
Reflect.set(compaction, "setExpanded", setExpanded);
rmSync(cwd, { recursive: true });
rmSync(agentDir, { recursive: true });
for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${extensions.length} extensions loaded as pi loads them; /tatui-status lists ${lines.length} patches, ${lines.length - notHeld.length} held; a fall-back in rare-states.ts sent ${fellBack.length} notice`);
process.exit(failures.length ? 1 : 0);
