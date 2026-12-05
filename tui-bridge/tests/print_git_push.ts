// Play one loop of /tui-git on a fake clock and print both versions every 40 ms, one line pair per frame
// that changes: pi-display's push diagram today, then tui's. Exits 1 if a line is wider than the width.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/print_git_push.ts [width]
import { visibleWidth } from "@earendil-works/pi-tui";
import { registerGitPush } from "../git-push.ts";

const { initTheme, theme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme("nightingale");

const width = Number(process.argv[2] ?? 80);
let clock = 3_600 * 1_000;
Date.now = () => clock;

const widgets = new Map<string, { render(width: number): readonly string[] }>();
const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
registerGitPush({ registerCommand: (name: string, spec: never) => commands.set(name, spec), on: () => {} } as never);
const ctx = {
  ui: {
    setWidget: (key: string, factory: ((tui: unknown, theme: unknown) => { render(width: number): readonly string[] }) | undefined) => {
      if (factory) widgets.set(key, factory({ requestRender: () => {} }, theme));
      else widgets.delete(key);
    },
    notify: (message: string) => console.log(`notice: ${message}`),
  },
};
await commands.get("tui-git")?.handler("", ctx);

const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "").trimEnd();
let failed = false;
let previous = "";
for (let ms = 0; ms <= 3_600; ms += 40) {
  clock = 3_600 * 1_000 + ms;
  const today = widgets.get("tui-bridge-git-today")?.render(width) ?? [];
  const tui = widgets.get("tui-bridge-git-tui")?.render(width) ?? [];
  for (const line of [...today, ...tui]) if (visibleWidth(line) > width) (failed = true), console.log(`TOO WIDE (${visibleWidth(line)}): ${plain(line)}`);
  const shown = `${plain(today[1] ?? "").padEnd(30)} | ${plain(tui[1] ?? "").padEnd(30)} | ${plain(tui[2] ?? "")}`;
  if (shown !== previous) console.log(`${String(ms).padStart(5)} ms  ${shown}`);
  previous = shown;
}
await commands.get("tui-git")?.handler("", ctx);
process.exit(failed ? 1 : 0);
