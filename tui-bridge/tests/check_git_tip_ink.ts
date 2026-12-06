// The landed push in /tui-git, at rest: the end dot `●` of tui's side must be drawn in the same codes
// as pi-display's side. Exits 1 if they differ (in nightingale, success is palette green 2). The wire
// is left out: how far it has landed by now is /tui-git's animation, not its colours.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/check_git_tip_ink.ts [theme]
import { registerGitPush } from "../git-push.ts";

const { initTheme, theme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme(process.argv[2] ?? "nightingale");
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
    notify: () => {},
  },
};
await commands.get("tui-git")?.handler("", ctx);

/** The text colour and faint in force at the last `glyph` of a line. */
function codesAt(line: string, glyph: string): string {
  let fg = "default";
  let faint = false;
  for (const [, code] of line.slice(0, line.lastIndexOf(glyph)).matchAll(/\x1b\[([0-9;]*)m/g)) {
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      if (params[i] === "38") {
        fg = params.slice(i, i + (params[i + 1] === "2" ? 5 : 3)).join(";");
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (params[i] === "48") i += params[i + 1] === "2" ? 4 : 2;
      else if (params[i] === "39" || params[i] === "0") fg = "default";
      else if (params[i] === "2") faint = true;
      else if (params[i] === "22") faint = false;
    }
  }
  return `${fg}${faint ? " faint" : ""}`;
}

// The loop lands at about 2.3 s and rests until 3.6 s. tui's spring moves only as it is drawn, so
// both sides are drawn every 40 ms up to 3.4 s, as pi would.
let today = "";
let tui = "";
for (let ms = 0; ms <= 3_400; ms += 40) {
  clock = 3_600 * 1_000 + ms;
  today = widgets.get("tui-bridge-git-today")?.render(80)[1] ?? "";
  tui = widgets.get("tui-bridge-git-tui")?.render(80)[1] ?? "";
}
let failed = false;
for (const glyph of ["●"]) {
  const [a, b] = [codesAt(today, glyph), codesAt(tui, glyph)];
  console.log(`${glyph} at rest · pi-display ${a} · tui ${b}${a === b ? "" : "  DIFFERENT"}`);
  failed ||= a !== b;
}
await commands.get("tui-git")?.handler("", ctx);
process.exit(failed ? 1 : 0);
