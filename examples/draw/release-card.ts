// Example 1: a command that drops a card into the chat. `/release-card 1.4.0` appends a thin-bordered
// card that lands row by row under confetti, then holds still; pi-tatui draws the entry, so a reopened
// session shows it at rest. chatAnimation refuses a bad spec with one sentence per field.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { chatAnimation } from "pi-tatui/draw";

export default function (pi: ExtensionAPI): void {
  pi.registerCommand("release-card", {
    description: "Show a release card",
    handler: async (args, ctx) => {
      const shown = chatAnimation(pi, {
        kind: "card",
        title: `Release ${args.trim() || "unnamed"}`,
        rows: [
          { label: "Tests", value: "412 passed" },
          { label: "Size", value: "1.2 MB" },
        ],
        footer: new Date().toISOString().slice(0, 10),
        celebrate: true,
      });
      if ("errors" in shown) ctx.ui.notify(shown.errors.join("; "), "warning");
    },
  });
}
