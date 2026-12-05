// Print one frame of the /tui gallery as plain text, at each width given, and check every line fits.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/print_gallery.ts [width ...]
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../index.ts";

const { initTheme, theme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme("nightingale");

const widths = process.argv.slice(2).map(Number);
let failed = false;
for (const width of widths.length ? widths : [80, 120]) {
  let component: { render(width: number): readonly string[] } | undefined;
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const pi = { registerCommand: (name: string, spec: never) => commands.set(name, spec), on: () => {} };
  extension(pi as never);
  const ctx = {
    ui: {
      setWidget: (_key: string, factory: ((tui: unknown, theme: unknown) => typeof component) | undefined) => {
        component = factory?.({ requestRender: () => {} }, theme);
      },
      notify: (message: string) => console.log(`notice: ${message}`),
    },
  };
  await commands.get("tui")?.handler("", ctx);
  const lines = component?.render(width) ?? [];
  console.log(`--- ${width} columns, ${lines.length} lines`);
  for (const line of lines) {
    const plain = line.replace(/\x1b\[[0-9;:]*m/g, "");
    if (visibleWidth(line) > width) {
      failed = true;
      console.log(`TOO WIDE (${visibleWidth(line)}): ${plain}`);
    } else console.log(plain.trimEnd());
  }
  await commands.get("tui")?.handler("", ctx);
}
process.exit(failed ? 1 : 0);
