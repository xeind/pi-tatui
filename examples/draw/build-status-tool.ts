// Example 2: a tool whose result row is an animation. The result carries the spec and the time it
// landed; renderResult draws it with animationView, which plays from that time and then holds. Pass
// context.state as the Playback: pi builds a new row view on every redraw, and a click or /replay must
// outlive that.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type ChatAnimationSpec, animationView } from "pi-tatui/draw";

type Details = { spec: ChatAnimationSpec; landedAt: number };

export default function (pi: ExtensionAPI): void {
  const playing = new Set<object>();
  pi.registerTool({
    name: "build_status",
    label: "Build status",
    description: "Report how the last build used its time",
    parameters: Type.Object({}),
    async execute() {
      const spec: ChatAnimationSpec = {
        kind: "segments",
        label: "Build time",
        parts: [
          { label: "install", value: 41, token: "muted" },
          { label: "compile", value: 96 },
          { label: "test", value: 128, token: "success" },
        ],
        max: 300,
        high: 240,
        crit: 280,
        unit: "s",
      };
      return { content: [{ type: "text", text: "install 41 s, compile 96 s, test 128 s" }], details: { spec, landedAt: Date.now() } satisfies Details };
    },
    renderResult(result, { expanded }, theme, context) {
      const { spec, landedAt } = result.details as Details;
      return animationView(spec, landedAt, theme, () => context.invalidate(), playing, expanded, context.state);
    },
  });
}
