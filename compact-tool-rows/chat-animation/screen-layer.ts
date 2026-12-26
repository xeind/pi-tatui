// Screen layers: cells drawn over pi's whole visible screen, above the transcript, the editor and
// the footer, by pi-tatui and by any extension (pi-tatui/draw). Each layer draws on a Stage the size
// of its box; the cells it leaves empty show pi's screen through. The "screen fx" patch
// (screen-fx.ts) stamps the layers onto pi's rows on every render and routes clicks on a clickable
// layer's cells to it. Without that patch (PI_TATUI_SAFE=1, "patches": false, the overlays plugin
// off, or a pi update that broke it), or in a pi without a screen (RPC, JSON and print modes), no
// layer draws, and screenLayerAvailable() says so first.
//
// The registry lives on globalThis, so a layer made through another copy of this module (an
// extension importing pi-tatui/draw) draws on the same screen.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { currentMotion, runFrames, stopFrames } from "../frame-clock.ts";
import { patchStates } from "../pi-patches.ts";
import type { Stage } from "./stage.ts";

/**
 * Where a layer sits. Rows and columns count from 0 at the top left of the terminal; a negative
 * `row` counts from the bottom (-1 is the last row). Boxes on the right end before the last column,
 * which pi's full screen keeps for its scrollbar; only "scrollbar" draws there. A box is cut to the
 * screen, so a layer may get fewer columns or rows than it asked for, or none.
 */
export type ScreenAnchor =
  /** The whole screen, the scrollbar column too. */
  | { at: "screen" }
  /** A box in a corner, moved inward by `inset` columns and rows. */
  | { at: "top-left" | "top-right" | "bottom-left" | "bottom-right"; columns: number; rows: number; inset?: { x?: number; y?: number } }
  /** A box from screen row `row` down, against the left or the right edge (right by default). */
  | { at: "row"; row: number; columns: number; rows?: number; side?: "left" | "right" }
  /** The scrollbar column: one column wide, from row `top` (0) for `rows` rows (to the bottom). */
  | { at: "scrollbar"; top?: number; rows?: number };

/** A layer's box on the screen: its first column and row, and its size. */
export type ScreenBox = { x: number; y: number; columns: number; rows: number };

/** A click on a layer's cells: the column and row inside its box, and the button (0 left, 1 middle, 2 right). */
export type LayerClick = { x: number; y: number; button: number };

export type ScreenLayerSpec = {
  anchor: ScreenAnchor;
  /**
   * Draw at `now` (Date.now() ms) on `stage`, the size of the box. Empty cells show pi's screen. A
   * still layer is drawn again only after update() or when its box changes; a moving one every frame.
   */
  draw(stage: Stage, now: number, theme: Theme): void;
  /** Higher draws on top; layers with the same z draw in the order they were made. 0 by default. */
  z?: number;
  /**
   * Until when (Date.now() ms) the layer moves, Infinity for as long as it lives. A moving layer
   * draws on the shared frame clock; a still one (the default) only when pi renders. Under motion
   * "reduced" or "off" nothing runs on the clock, and a moving layer is drawn at `movesUntil` (at
   * the time it was made, when that is Infinity): its still frame.
   */
  movesUntil?: number;
  /** Draw over pi's own overlays (selectors, dialogs) too. Off by default: they stay readable. */
  overOverlays?: boolean;
  /**
   * Read on every frame pi draws: when what it returns changes, a still layer is drawn again. For a
   * layer that follows pi's state (a scroll position), without update() calls or frames of its own.
   */
  redrawKey?(): string;
  /**
   * Makes the layer clickable: a press on a cell it drew comes here, and pi never sees it. Return
   * false to hand that press to pi instead, so a drag from the cell selects text as it would without
   * the layer.
   */
  onClick?(click: LayerClick): boolean | void;
  /**
   * The pointer moved onto a cell the layer drew (the cell inside its box), or off its cells
   * (undefined). It counts as off them when the pane loses focus, and 1.5 s after the last mouse
   * report: the terminal does not say that the pointer left its pane. pi sees the move too.
   */
  onHover?(cell: { x: number; y: number } | undefined): void;
  /** Called once if the layer stops before remove(): the patch failed, or pi-tatui's session ended or started without a screen. */
  onStop?(reason: string): void;
};

export type ScreenLayerHandle = {
  /** Whether the layer is on screen. False when it was made while unavailable, removed, or stopped. */
  readonly active: boolean;
  /** Why it is not active, or undefined while it is. */
  readonly reason: string | undefined;
  /** Change part of the spec and draw again. Does nothing once the layer is not active. */
  update(changes: Partial<ScreenLayerSpec>): void;
  /** Take the layer off the screen. */
  remove(): void;
};

/** A live layer: its spec, its place in the order, and what it drew last (for clicks and a still redraw). */
export type LayerEntry = {
  spec: ScreenLayerSpec;
  seq: number;
  born: number;
  version: number;
  drawn?: { key: string; box: ScreenBox; stage: Stage; hidden: ScreenBox[] };
  stop(reason: string): void;
};

type Registry = {
  layers: Set<LayerEntry>;
  seq: number;
  /** The frame clock's owner for every moving layer. */
  owner: object;
  requestRender: (() => void) | undefined;
  theme: Theme | undefined;
  /** Whether the click wrapper is in place. */
  clicks: boolean;
  /** pi-tatui's session started in a pi that draws no screen. Unset until a session starts: layers made before then wait for it. */
  screenless?: boolean;
};

const REGISTRY = Symbol.for("pi-tatui.screen-layers");
const registry: Registry = ((globalThis as Record<symbol, Registry | undefined>)[REGISTRY] ??= {
  layers: new Set(),
  seq: 0,
  owner: {},
  requestRender: undefined,
  theme: undefined,
  clicks: false,
});

/** The registry, for screen-fx.ts. */
export function layerRegistry(): Registry {
  return registry;
}

const NO_SCREEN = "pi draws no screen in this mode";

/** Why no layer can draw now, or undefined when layers draw. */
function unavailable(): string | undefined {
  if (registry.screenless) return NO_SCREEN;
  const state = patchStates().get("screen fx");
  if (!state) return "pi-tatui's screen fx patch is not loaded";
  if (state.state !== "held") return `pi-tatui's screen fx patch is ${state.state}${state.reason ? ` (${state.reason})` : ""}`;
  return undefined;
}

/**
 * Whether a layer made now would draw; with `{ clicks: true }`, whether its clicks would reach it
 * too. False with PI_TATUI_SAFE=1, "patches": false, the overlays plugin off, a patch that pi
 * refused, or a pi without a screen (known once pi-tatui's session has started): draw your fallback
 * then (a widget, a notice).
 */
export function screenLayerAvailable(options: { clicks?: boolean } = {}): boolean {
  return unavailable() === undefined && (!options.clicks || registry.clicks);
}

/** Where `anchor` puts its box on a `columns` x `rows` screen, cut to the screen; undefined when nothing of it fits. */
export function anchorBox(anchor: ScreenAnchor, columns: number, rows: number): ScreenBox | undefined {
  // The last column belongs to pi's scrollbar; boxes on the right end before it.
  const inner = Math.max(0, columns - 1);
  const cut = (x: number, y: number, width: number, height: number): ScreenBox | undefined => {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const w = Math.min(x + width, anchor.at === "screen" || anchor.at === "scrollbar" ? columns : inner) - x0;
    const h = Math.min(y + height, rows) - y0;
    return w > 0 && h > 0 ? { x: x0, y: y0, columns: w, rows: h } : undefined;
  };
  const size = (n: number) => Math.max(0, Math.floor(n));
  switch (anchor.at) {
    case "screen":
      return cut(0, 0, columns, rows);
    case "scrollbar": {
      const top = size(anchor.top ?? 0);
      return cut(columns - 1, top, 1, anchor.rows === undefined ? rows - top : size(anchor.rows));
    }
    case "row": {
      const width = Math.min(size(anchor.columns), inner);
      const y = anchor.row < 0 ? rows + Math.ceil(anchor.row) : size(anchor.row);
      return cut(anchor.side === "left" ? 0 : inner - width, y, width, size(anchor.rows ?? 1));
    }
    default: {
      const width = Math.min(size(anchor.columns), inner);
      const height = Math.min(size(anchor.rows), rows);
      const dx = size(anchor.inset?.x ?? 0);
      const dy = size(anchor.inset?.y ?? 0);
      const x = anchor.at.endsWith("left") ? dx : inner - width - dx;
      const y = anchor.at.startsWith("top") ? dy : rows - height - dy;
      return cut(x, y, width, height);
    }
  }
}

/** The time a layer draws at: now, or its still frame when the motion setting holds the screen still. */
export function drawTime(entry: LayerEntry, now: number): number {
  const until = entry.spec.movesUntil;
  if (until === undefined || currentMotion() === "full" || until <= now) return now;
  return Number.isFinite(until) ? until : entry.born;
}

const moving = (now: number) => currentMotion() === "full" && [...registry.layers].some((entry) => (entry.spec.movesUntil ?? 0) > now);

/** Run the frame clock while some layer moves; one last render after the last one stops. */
function syncClock(): void {
  if (!moving(Date.now())) {
    stopFrames(registry.owner);
    return;
  }
  // Layers draw above pi's overlays, where the user sees them: they keep moving while the clock is held.
  runFrames(
    registry.owner,
    (now) => {
      registry.requestRender?.();
      return moving(now);
    },
    { whileHeld: true },
  );
}

function changed(): void {
  syncClock();
  registry.requestRender?.();
}

/** Show a layer over pi's screen. Check screenLayerAvailable() first to pick a fallback. */
export function screenLayer(spec: ScreenLayerSpec): ScreenLayerHandle {
  let reason = unavailable();
  let entry: LayerEntry | undefined;
  const end = (why: string) => {
    if (!entry) return;
    registry.layers.delete(entry);
    entry = undefined;
    reason = why;
  };
  if (reason === undefined) {
    entry = {
      spec: { ...spec },
      seq: registry.seq++,
      born: Date.now(),
      version: 0,
      stop(why) {
        const onStop = entry?.spec.onStop;
        end(why);
        try {
          onStop?.(why);
        } catch {
          // A caller's callback never breaks the others' stop.
        }
      },
    };
    registry.layers.add(entry);
    changed();
  }
  return {
    get active() {
      return entry !== undefined;
    },
    get reason() {
      return reason;
    },
    update(changes) {
      if (!entry) return;
      entry.spec = { ...entry.spec, ...changes };
      entry.version++;
      changed();
    },
    remove() {
      if (!entry) return;
      end("removed");
      changed();
    },
  };
}

/** Stop every layer, telling each once why. */
export function stopScreenLayers(reason: string): void {
  for (const entry of [...registry.layers]) entry.stop(reason);
  stopFrames(registry.owner);
}

/** pi-tatui's session gives the layers its redraw and theme; undefined at shutdown. */
export function attachScreenLayers(host: { requestRender(): void; theme: Theme } | undefined): void {
  registry.requestRender = host ? () => host.requestRender() : undefined;
  registry.theme = host?.theme;
  if (host) registry.screenless = false;
}

/** pi-tatui's session started without a screen: every layer stops, and none can be made. */
export function refuseScreenLayers(): void {
  registry.screenless = true;
  stopScreenLayers(NO_SCREEN);
}
