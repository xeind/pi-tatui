// Loading tui and painting into its cells off screen. No Node or pi imports, so any package that
// draws with tui (tui-bridge's widgets, pi-display's braille) can share it.

export type Tui = typeof import("tui");
export type Frame = import("tui").Frame;
type Cells = ReturnType<Tui["createCells"]>;
type Styles = ReturnType<Tui["createStyles"]>;

let loading: Promise<Tui | undefined> | undefined;
let loaded: Tui | undefined;

/** The tui library, or undefined when it cannot load. Loaded once, on first use. */
export function loadTui(): Promise<Tui | undefined> {
  loading ??= import("tui").then(
    (lib) => (loaded = lib as Tui),
    () => undefined,
  );
  return loading;
}

/** The tui library if `loadTui` has finished loading it, for code that draws synchronously. */
export function loadedTui(): Tui | undefined {
  return loaded;
}

/**
 * A frame over `cells` for tui's drawing calls, outside tui's own app loop. tui 0.2.0 does not export
 * `createFrame`, so the frame is built here: no keys, mouse, focus or graphics, since pi owns those.
 * `animate` is whatever the caller needs a drawing that still moves to do.
 */
export function paintFrame(
  tui: Tui,
  cells: Cells,
  styles: Styles,
  options: { theme?: Frame["theme"]; time?: number; delta?: number; animate?: () => void } = {},
): Frame {
  return {
    cells,
    styles,
    theme: options.theme ?? tui.defaultTheme,
    rect: { x: 0, y: 0, columns: cells.columns, rows: cells.rows },
    cursor: null,
    time: options.time ?? 0,
    delta: options.delta ?? 0,
    fps: 0,
    held: () => false,
    copy: () => {},
    animate: options.animate ?? (() => {}),
    animating: false,
    pointer: { x: -1, y: -1 },
    graphics: false,
    graphicsOut: [],
    mouse: false,
    regions: [],
    owner: "",
    focusables: [],
    focused: "",
    serial: 0,
    generation: 0,
    seen: new Set(),
    trapDepth: 0,
    agents: [],
    traps: [],
    redraw: () => {},
  };
}
