// A persistent widget above pi's editor for any extension: it draws on a Stage in pi's theme, asks for
// frames on the shared frame clock while its draw says it moves, and asks for none once it holds still.
// Public pi API only (ctx.ui.setWidget).
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { runFrames, stopFrames } from "../frame-clock.ts";
import { Stage } from "./stage.ts";

/** What a widget shows and how it draws it. */
export type TuiWidgetSpec<T> = {
  /** Rows the widget takes above the editor. */
  rows: number;
  /** What it shows first; update() replaces it. */
  data: T;
  /** Draw `data` at `now` (Date.now() ms) on `stage`, as wide as the terminal. Returns true while it moves. */
  draw(stage: Stage, data: T, now: number, theme: Theme): boolean;
};

/** A shown widget: give it new data, or take it away. */
export type TuiWidget<T> = {
  update(data: T): void;
  remove(): void;
};

/** Show a widget above pi's editor under `key`. Another call with the same key replaces it. */
export function tuiWidget<T>(ctx: ExtensionContext, key: string, spec: TuiWidgetSpec<T>): TuiWidget<T> {
  const owner = {};
  let data = spec.data;
  let removed = false;
  /** pi has replaced or cleared the widget: the key may name another one now. */
  let disposed = false;
  let requestRender: (() => void) | undefined;
  if (ctx.hasUI) {
    ctx.ui.setWidget(key, (tui, theme) => {
      requestRender = () => tui.requestRender();
      disposed = false;
      return {
        render(width: number): string[] {
          const stage = new Stage(width, spec.rows);
          let moving = false;
          try {
            moving = spec.draw(stage, data, Date.now(), theme);
          } catch {
            // A throw inside pi's render would end pi: a broken draw shows what it drew so far, still.
          }
          if (moving) runFrames(owner, () => (requestRender?.(), true));
          else stopFrames(owner);
          return stage.lines(theme.getColorMode());
        },
        invalidate() {},
        // pi disposes a widget it replaces or clears, at shutdown too: its frames end with it.
        dispose() {
          disposed = true;
          stopFrames(owner);
          requestRender = undefined;
        },
      };
    });
  }
  return {
    update(next: T) {
      if (removed) return;
      data = next;
      requestRender?.();
    },
    remove() {
      if (removed) return;
      removed = true;
      stopFrames(owner);
      requestRender = undefined;
      if (ctx.hasUI && !disposed) ctx.ui.setWidget(key, undefined);
    },
  };
}
