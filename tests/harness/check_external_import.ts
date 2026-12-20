// Another extension, outside this package, imports `pi-tatui/draw` the way a user's extension does:
// a throwaway extension in a temporary folder, with pi-tatui in its node_modules, loaded by pi's own
// loader (discoverAndLoadExtensions, jiti with pi's aliases). Its command calls tuiWidget and
// chatAnimation; the check runs the command with a fake UI and runtime, and checks what they did.
// No network: pi-tatui is a symlink to this repository.
// Usage, from this folder: node --import ./register.mjs check_external_import.ts
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
const { discoverAndLoadExtensions } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/index.js`);

const EXTENSION = `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { chatAnimation, tuiWidget } from "pi-tatui/draw";

export default function (pi: ExtensionAPI): void {
  pi.registerCommand("draw-probe", {
    description: "Use pi-tatui/draw from outside the package",
    handler: async (_args, ctx) => {
      const widget = tuiWidget(ctx, "draw-probe", {
        rows: 1,
        data: "probe",
        draw: (stage, data, _now, theme) => (stage.layer().put(0, 0, data, { fg: theme.colors.accent }), false),
      });
      widget.update("probe updated");
      const shown = chatAnimation(pi, { kind: "kpi", columns: [{ label: "Probe", value: 1 }, { label: "Loader", value: "pi" }] });
      if ("errors" in shown) throw new Error(shown.errors.join(" "));
    },
  });
}
`;

const failures: string[] = [];
const root = mkdtempSync(join(tmpdir(), "pi-tatui-external-"));
try {
  const extension = join(root, "extension");
  mkdirSync(join(extension, "node_modules"), { recursive: true });
  mkdirSync(join(root, "agent"));
  symlinkSync(fileURLToPath(new URL("../../", import.meta.url)), join(extension, "node_modules", "pi-tatui"), "dir");
  writeFileSync(join(extension, "index.ts"), EXTENSION);

  const result = await discoverAndLoadExtensions([join(extension, "index.ts")], root, join(root, "agent"));
  for (const { path, error } of result.errors) failures.push(`pi did not load ${path}: ${error}`);
  const command = result.extensions[0]?.commands.get("draw-probe");
  if (!command) failures.push("the extension registered no draw-probe command");
  else {
    const appended: { customType: string; data: unknown }[] = [];
    result.runtime.appendEntry = (customType: string, data: unknown) => appended.push({ customType, data });
    type View = { render(width: number): string[] };
    let factory: ((tui: object, theme: unknown) => View) | undefined;
    const ctx = { hasUI: true, ui: { theme, setWidget: (key: string, content: typeof factory) => key === "draw-probe" && (factory = content) } };
    await command.handler("", ctx);
    const line = factory?.({ requestRender() {} }, theme).render(40)[0]?.replace(/\x1b\[[0-9;:]*m/g, "");
    if (line !== "probe updated") failures.push(`tuiWidget drew ${JSON.stringify(line)}, want "probe updated"`);
    if (appended[0]?.customType !== "pi-tatui.chat-animation") failures.push(`chatAnimation appended ${JSON.stringify(appended)}`);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · an extension outside the package loads pi-tatui/draw through pi's loader and calls tuiWidget and chatAnimation`);
process.exit(failures.length ? 1 : 0);
