// The thinking line hides hidden thinking through pi's public API where pi has it, and through its
// patch where pi does not:
//   - on the pi the harness runs (1.5.0 or newer), a session start calls
//     ctx.ui.setHiddenThinkingLabel(""), and /tatui-status says "held + public hook" on the thinking
//     line, in one row at 44 columns;
//   - with that API, a reply with hidden thinking draws as pi draws it with an empty label: pi did the
//     hiding, the patch removed nothing;
//   - the rows match what the patch draws on its own from pi's default label, at widths 13 to 160
//     (narrower, pi wraps "Thinking..." and the patch misses it; the public path has no such limit);
//   - with a ui that lacks the API, the patch hides the placeholder again and /tatui-status says held;
//   - piAtLeast gates the API on pi's version, as pi before 1.5.0 drew blank rows for an empty label.
// Usage, from this folder: node --import ./register.mjs check_thinking_hook.ts
import { AssistantMessageComponent, getMarkdownTheme, VERSION } from "@earendil-works/pi-coding-agent";
import { PI_THEME } from "./pi-release.mjs";
import { registerThinkingLine } from "../../compact-tool-rows/thinking-line.ts";
import { patchStatusLines, piAtLeast } from "../../compact-tool-rows/pi-patches.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;:]*m/g, "");

for (const [version, min, want] of [["1.10.0", "1.5.0", true], ["1.5.0", "1.5.0", true], ["1.4.9", "1.5.0", false], ["0.70.2", "1.5.0", false], ["2.0.0", "1.5.0", true]] as const) {
  if (piAtLeast(version, min) !== want) failures.push(`piAtLeast(${version}, ${min}) is ${!want}`);
}
if (!piAtLeast(VERSION, "1.5.0")) failures.push(`the harness runs pi ${VERSION}, older than the public path needs`);

const handlers: Function[] = [];
const pi: any = { on: (name: string, fn: Function) => name === "session_start" && handlers.push(fn) };
registerThinkingLine(pi);
const labels: (string | undefined)[] = [];
const start = (ui: object) => {
  for (const fn of handlers) fn({}, { hasUI: true, ui });
};
const statusOf = () => patchStatusLines("").find((line) => line.trim().startsWith("thinking line"))?.trim() ?? "no thinking line row";

// The public path.
start({ theme, setHiddenThinkingLabel: (label?: string) => labels.push(label) });
if (JSON.stringify(labels) !== JSON.stringify([""])) failures.push(`session start set the label to ${JSON.stringify(labels)}, want [""]`);
const publicStatus = statusOf();
if (!/^thinking line +held \+ public hook$/.test(publicStatus)) failures.push(`/tatui-status on the public path: ${publicStatus}`);
// pi's notice pads it by a cell, and the last cell stays blank.
const row = patchStatusLines("").find((line) => line.includes("thinking line")) ?? "";
if (row.length + 1 > 43) failures.push(`/tatui-status's thinking line row is ${row.length + 1} cells, wider than 43: ${row}`);

const LONG = "the retry test waits on a timer that the fake clock never moves, so it hangs";
const CASES: Record<string, unknown[]> = {
  "thinking, then text": [{ type: "thinking", thinking: "hmm" }, { type: "text", text: `**Done.** ${LONG}` }],
  "text, thinking, text": [{ type: "text", text: "First." }, { type: "thinking", thinking: "check" }, { type: "text", text: `Then ${LONG}` }],
  "thinking only": [{ type: "thinking", thinking: "hmm" }],
  "thinking, then a tool call": [{ type: "thinking", thinking: "hmm" }, { type: "toolCall", id: "t1", name: "read", arguments: {} }],
};
const reply = (content: unknown[], label: string) =>
  new AssistantMessageComponent({ role: "assistant", content, timestamp: 0, stopReason: "stop" } as any, true, getMarkdownTheme(), label, 1);
const piOwn = Reflect.get(AssistantMessageComponent.prototype, Symbol.for("thinking-line:original-render")) as (this: unknown, width: number) => string[];
/** The narrowest width at which pi draws "Thinking..." on one row: the label and a pad cell each side. */
const PATCH_FROM = "Thinking...".length + 2;
let compared = 0;
for (const [name, content] of Object.entries(CASES)) {
  const viaHook = reply(content, "");
  for (let width = 8; width <= 160; width++) {
    const drawn = viaHook.render(width);
    const own = piOwn.call(viaHook, width);
    if (JSON.stringify(drawn.map(plain)) !== JSON.stringify(own.map(plain))) {
      failures.push(`${name} at ${width}: the patch changed pi's rows on the public path: ${JSON.stringify(drawn.map(plain))} vs ${JSON.stringify(own.map(plain))}`);
      break;
    }
    if (drawn.some((line) => plain(line).includes("Thinking..."))) {
      failures.push(`${name} at ${width}: the placeholder shows`);
      break;
    }
    // Narrower than the placeholder, pi wraps it, and the patch, which looks for whole rows, misses it.
    if (width < PATCH_FROM) continue;
    const viaPatch = reply(content, "Thinking...").render(width);
    if (JSON.stringify(drawn) !== JSON.stringify(viaPatch)) {
      failures.push(`${name} at ${width}: the public path draws ${JSON.stringify(drawn.map(plain))}, the patch ${JSON.stringify(viaPatch.map(plain))}`);
      break;
    }
    compared++;
  }
}

// The fallback: a ui without the API.
start({ theme });
const fallbackStatus = statusOf();
if (!/ held$/.test(fallbackStatus) || fallbackStatus.includes("public hook")) failures.push(`/tatui-status without the API: ${fallbackStatus}`);
const hidden = reply(CASES["thinking, then text"], "Thinking...").render(80).map(plain);
if (hidden.some((line) => line.includes("Thinking..."))) failures.push(`without the API the patch left the placeholder: ${JSON.stringify(hidden)}`);

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(
  `${failures.length ? `FAIL ${failures.length}` : "ok"} · pi ${VERSION}: hidden thinking through ui.setHiddenThinkingLabel(""), no placeholder at widths 8-160, and ${compared} renders of ${Object.keys(CASES).length} replies (widths ${PATCH_FROM}-160) match the patch's rows; without the API the patch hides it and /tatui-status says held`,
);
process.exit(failures.length ? 1 : 0);
