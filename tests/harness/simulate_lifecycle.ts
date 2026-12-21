// Lifecycle cases A1-A6 and A8 of animation-review-handoff.md: shutdown, reload, double load,
// mid-animation shutdown, idle, stacking and per-call memory of the pi animation extensions.
// Usage: node --import ./register.mjs simulate_lifecycle.ts [case ...]
// With no case it runs every case, each in its own child process, and prints one RESULT per case.
//
// The stubs give every extension a real redraw loop: setWidget calls the factory with a `tui` whose
// requestRender() is counted and schedules a coalesced render pass, as pi-tui does (nextTick, 16 ms
// minimum). A tool row's context.invalidate() calls the same requestRender(), as pi's does.
// pi's agent directory and the durable-subagents CLI are temporary fixtures, so nothing under
// ~/.pi is read or written.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const CASES = ["A1", "A2", "A2-control", "A2-single", "A3", "A4:tool", "A4:ask", "A4:queued", "A4:thinking", "A4:compaction", "A4:overlay", "A4:poll", "A4:table", "A4:all", "A5", "A6", "A8"];
const sleep = (ms: number) => new Promise<void>((done) => realTimers.setTimeout(done, ms));
const realTimers = { setInterval, setTimeout, clearInterval, clearTimeout };

if (process.argv.length <= 2 || process.argv[2] === "all") await runParent(CASES);
else if (process.argv[2] === "parent") await runParent(process.argv.slice(3));
else await runChild(process.argv[2]);

async function runParent(cases: string[]): Promise<void> {
  for (const name of cases) {
    const started = Date.now();
    const child = spawn(process.execPath, ["--expose-gc", ...process.execArgv, SELF, name], { cwd: dirname(SELF), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let shutdownAt = 0;
    let agentDir = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      for (const line of String(chunk).split("\n")) {
        if (line.startsWith("SHUTDOWN ")) shutdownAt = Number(line.slice(9));
        if (line.startsWith("AGENTDIR ")) agentDir = line.slice(9);
      }
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    const killer = realTimers.setTimeout(() => child.kill("SIGKILL"), 15_000);
    const { code, signal, exitedAt } = await new Promise<{ code: number | null; signal: string | null; exitedAt: number }>((done) =>
      child.on("exit", (code, signal) => done({ code, signal, exitedAt: Date.now() })),
    );
    realTimers.clearTimeout(killer);
    if (agentDir) rmSync(agentDir, { recursive: true, force: true });
    const resultLine = out.split("\n").find((line) => line.startsWith("RESULT "));
    const result = resultLine ? JSON.parse(resultLine.slice(7)) : { error: "no RESULT line", stdout: out.slice(-2000) };
    result.exit = { code, signal, exitAfterShutdownMs: shutdownAt ? exitedAt - shutdownAt : undefined, wallMs: exitedAt - started };
    if (err.trim()) result.stderr = err.trim().split("\n").slice(-8);
    console.log(`RESULT ${name} ${JSON.stringify(result)}`);
  }
}

async function runChild(name: string): Promise<void> {
  // Fixtures first: pi computes paths from PI_CODING_AGENT_DIR when its modules load.
  const agentDir = mkdtempSync(join(tmpdir(), "simulate-lifecycle-"));
  console.log(`AGENTDIR ${agentDir}`);
  const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
  const workflowFile = join(agentDir, "workflow.json");
  mkdirSync(packageDir, { recursive: true });
  mkdirSync(join(agentDir, "dsa"), { recursive: true });
  writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
  writeFileSync(
    join(packageDir, "status.mjs"),
    `import { readFileSync } from "node:fs";
const state = JSON.parse(readFileSync(${JSON.stringify(workflowFile)}, "utf8"));
setTimeout(() => console.log(JSON.stringify(state.workflow)), state.delayMs ?? 0);
`,
  );
  const writeWorkflow = (sealed: boolean, delayMs = 0) => {
    const now = Date.now();
    const call = { key: "tasks:0", gen: 1, callId: "c1", agent: "delegate", phase: sealed ? "sealed" : "running", startedAt: now - 5000, ...(sealed ? { endedAt: now, result: { status: "ok" } } : {}) };
    writeFileSync(workflowFile, JSON.stringify({ delayMs, workflow: { wid: "wf-1", status: sealed ? "done" : "running", startedAt: now - 5000, ...(sealed ? { endedAt: now } : {}), calls: [call] } }));
  };
  writeWorkflow(false);
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.DSA_HOME = join(agentDir, "dsa");

  // pi reloads with fresh module instances (jiti moduleCache: false after clearExtensionCache()).
  // An entry imported with ?load=N passes the same query to its relative imports, so each load gets
  // its own copy of every extension module while pi's packages stay shared.
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const load = context.parentURL?.startsWith("file:") ? new URL(context.parentURL).searchParams.get("load") : null;
      if (load && specifier.startsWith(".") && resolved.url.startsWith("file:")) return { ...resolved, url: `${resolved.url.split("?")[0]}?load=${load}` };
      return resolved;
    },
  });

  type TimerRecord = { kind: "interval" | "timeout"; site: string; cleared: boolean; fired: boolean };
  const timers = new Map<unknown, TimerRecord>();
  const siteOf = (): string | undefined => {
    const frame = (new Error().stack ?? "").split("\n").slice(2).find((line) => line.includes("/pi/extensions/") && !line.includes("/tests/harness/"));
    return frame?.replace(/^\s*at\s+/, "").replace(/file:\/\/\/Users\/[^/]+\/\.agents\/pi\/extensions\//, "").replace(/\?load=\d+/, "");
  };
  const trackedSetInterval = (fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const site = siteOf();
    const handle = realTimers.setInterval(fn, ms, ...rest);
    if (site) timers.set(handle, { kind: "interval", site, cleared: false, fired: false });
    return handle;
  };
  const trackedSetTimeout = (fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const site = siteOf();
    let record: TimerRecord | undefined;
    const handle = realTimers.setTimeout((...args: unknown[]) => {
      if (record) record.fired = true;
      fn(...args);
    }, ms, ...rest);
    if (site) timers.set(handle, (record = { kind: "timeout", site, cleared: false, fired: false }));
    return handle;
  };
  type TimerHandle = Parameters<typeof clearTimeout>[0];
  const clear = (real: (handle: TimerHandle) => void) => (handle: TimerHandle) => {
    const record = timers.get(handle);
    if (record) record.cleared = true;
    real(handle);
  };
  Object.assign(globalThis, {
    setInterval: trackedSetInterval,
    setTimeout: trackedSetTimeout,
    clearInterval: clear(realTimers.clearInterval),
    clearTimeout: clear(realTimers.clearTimeout),
  });
  const liveTimers = () => [...timers.values()].filter((t) => !t.cleared && !(t.kind === "timeout" && t.fired)).map((t) => `${t.kind} ${t.site}`);
  const activeTimeouts = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;

  const trackedCollections: { ref: WeakRef<{ size: number }>; site: string }[] = [];
  if (name === "A8") {
    const RealMap = Map;
    const RealSet = Set;
    class TrackedMap<K, V> extends RealMap<K, V> {
      constructor(entries?: Iterable<readonly [K, V]> | null) {
        super(entries);
        const site = siteOf();
        if (site) trackedCollections.push({ ref: new WeakRef(this), site });
      }
    }
    class TrackedSet<T> extends RealSet<T> {
      constructor(values?: Iterable<T> | null) {
        super(values);
        const site = siteOf();
        if (site) trackedCollections.push({ ref: new WeakRef(this), site });
      }
    }
    Object.assign(globalThis, { Map: TrackedMap, Set: TrackedSet });
  }

  const timersBaseline = activeTimeouts();
  const piAgent: any = await import("@earendil-works/pi-coding-agent");
  const piTui: any = await import("@earendil-works/pi-tui");
  piAgent.initTheme("nightingale");
  const { AssistantMessageComponent, UserMessageComponent } = piAgent;
  const { TruncatedText, rgbColor } = piTui;

  const pristine = new Map<object, { name: string; keys: Map<PropertyKey, unknown> }>();
  for (const [moduleName, mod] of [["pi-coding-agent", piAgent], ["pi-tui", piTui]] as const) {
    for (const [exportName, value] of Object.entries(mod)) {
      const proto: unknown = typeof value === "function" ? value.prototype : undefined;
      if (typeof proto !== "object" || proto === null || pristine.has(proto)) continue;
      const keys = new Map<PropertyKey, unknown>();
      for (const key of Reflect.ownKeys(proto)) {
        const d = Object.getOwnPropertyDescriptor(proto, key);
        keys.set(key, d?.value ?? d?.get);
      }
      pristine.set(proto, { name: `${moduleName}:${exportName}`, keys });
    }
  }
  const prototypeChanges = (): string[] => {
    const changes: string[] = [];
    for (const [proto, { name: className, keys }] of pristine) {
      const now = new Set(Reflect.ownKeys(proto));
      for (const [key, value] of keys) {
        const d = Object.getOwnPropertyDescriptor(proto, key);
        if (!d) changes.push(`${className}.${String(key)} removed`);
        else if ((d.value ?? d.get) !== value) changes.push(`${className}.${String(key)} replaced`);
        now.delete(key);
      }
      for (const key of now) changes.push(`${className}.${String(key)} added`);
    }
    return changes;
  };

  const grey = rgbColor(128, 128, 128);
  const colorBase: Record<string, unknown> = {
    accent: rgbColor(0, 180, 255), success: rgbColor(120, 200, 100), error: rgbColor(230, 60, 60), warning: rgbColor(240, 160, 60),
    mdLink: rgbColor(100, 160, 240), syntaxKeyword: rgbColor(170, 120, 220), syntaxString: rgbColor(150, 190, 110), toolDiffAdded: rgbColor(100, 200, 100),
    toolDiffRemoved: rgbColor(220, 80, 80), toolDiffContext: rgbColor(150, 150, 150), toolOutput: rgbColor(180, 180, 180), text: rgbColor(210, 210, 210),
    dim: rgbColor(150, 150, 150), muted: rgbColor(170, 170, 170), border: rgbColor(110, 110, 110), borderMuted: rgbColor(80, 80, 80),
    selectedBg: rgbColor(40, 60, 80), toolPendingBg: rgbColor(30, 30, 40), toolSuccessBg: rgbColor(30, 45, 30), toolErrorBg: rgbColor(50, 30, 30),
    userMessageBg: rgbColor(35, 35, 35), userMessageText: rgbColor(220, 220, 220),
  };
  const colors = new Proxy(colorBase, { get: (target, key) => (key in target ? target[key as string] : grey) });
  const theme: any = {
    colors,
    fg: (_token: string, text: string) => text,
    bg: (_token: string, text: string) => text,
    bold: (text: string) => text,
    getColorMode: () => "truecolor",
    style: (text: string) => text,
    appearance: "dark",
  };

  const mounted = new Set<{ render(width: number): unknown }>();
  const loop = {
    calls: [] as { at: number; site: string }[],
    frames: [] as number[],
    errors: [] as string[],
    stopped: false,
    pending: false,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    lastFrame: 0,
  };
  const frame = () => {
    loop.timer = undefined;
    loop.pending = false;
    if (loop.stopped) return;
    loop.lastFrame = Date.now();
    loop.frames.push(loop.lastFrame);
    for (const component of mounted) {
      try {
        component.render(120);
      } catch (error) {
        loop.errors.push(`render: ${(error as Error).stack?.split("\n").slice(0, 3).join(" | ")}`);
      }
    }
  };
  const tui: any = {
    terminal: { rows: 40, columns: 120 },
    requestRender() {
      loop.calls.push({ at: Date.now(), site: siteOf() ?? "harness" });
      if (loop.pending || loop.stopped) return;
      loop.pending = true;
      process.nextTick(() => {
        if (loop.stopped) return (loop.pending = false);
        loop.timer = realTimers.setTimeout(frame, Math.max(0, 16 - (Date.now() - loop.lastFrame)));
      });
    },
  };
  const stopLoop = () => {
    loop.stopped = true;
    if (loop.timer) realTimers.clearTimeout(loop.timer);
    loop.timer = undefined;
    loop.pending = false;
  };
  const callsSince = (from: number, to = Infinity) => loop.calls.filter((c) => c.at >= from && c.at < to);
  const bySite = (calls: { site: string }[]) => calls.reduce<Record<string, number>>((acc, c) => ((acc[c.site] = (acc[c.site] ?? 0) + 1), acc), {});

  // Shared across loads, as pi's event bus and terminal are.
  const bus = {
    listeners: new Map<string, Set<Function>>(),
    on(channel: string, fn: Function) {
      const set = bus.listeners.get(channel) ?? new Set();
      bus.listeners.set(channel, set);
      set.add(fn);
      return () => set.delete(fn);
    },
    emit(channel: string, data: unknown) {
      for (const fn of bus.listeners.get(channel) ?? []) fn(data);
    },
    count: () => [...bus.listeners.values()].reduce((n, set) => n + set.size, 0),
  };
  const widgets = new Map<string, { render(width: number): unknown } | undefined>();
  const inputListeners = new Set<Function>();
  const widgetFactories: WeakRef<object>[] = [];
  const ui: any = {
    theme,
    setWidget(widgetName: string, content: ((tui: unknown, theme: unknown) => any) | undefined) {
      const old = widgets.get(widgetName);
      if (old) mounted.delete(old);
      if (content === undefined) return void widgets.set(widgetName, undefined);
      widgetFactories.push(new WeakRef(content));
      const component = content(tui, theme);
      widgets.set(widgetName, component);
      mounted.add(component);
    },
    onTerminalInput(fn: Function) {
      inputListeners.add(fn);
      return () => inputListeners.delete(fn);
    },
    setWorkingMessage() {},
    setTitle() {},
    notify() {},
    select: async (_title: string, labels: string[]) => labels[0],
    custom(factory: Function) {
      return new Promise((done) => {
        const component = factory(tui, theme, { matches: () => false }, done);
        mounted.add(component);
      });
    },
  };
  const ctx: any = {
    hasUI: true,
    cwd: "/tmp",
    ui,
    sessionManager: { getBranch: () => [], getSessionName: () => undefined },
    model: { id: "model-a" },
    thinkingLevel: "high",
    getContextUsage: () => ({ tokens: 40_000 }),
  };
  process.on("uncaughtException", (error) => loop.errors.push(`uncaught: ${error.stack?.split("\n").slice(0, 3).join(" | ")}`));
  process.on("unhandledRejection", (error) => loop.errors.push(`unhandled: ${String((error as Error)?.stack ?? error).split("\n").slice(0, 3).join(" | ")}`));

  type Instance = { handlers: Map<string, Function[]>; commands: Map<string, any>; tools: Map<string, any>; resolvers: any[]; pi: any };
  const ENTRIES = ["compact-tool-rows/index.ts", "user-message-bar.ts", "rare-states.ts"];
  const importExtensions = (load: number) => Promise.all(ENTRIES.map((entry) => import(`${new URL(`../../${entry}`, import.meta.url).href}?load=${load}`)));
  async function load(n: number): Promise<Instance> {
    const modules = await importExtensions(n);
    const inst: Instance = { handlers: new Map(), commands: new Map(), tools: new Map(), resolvers: [], pi: undefined };
    inst.pi = {
      on: (event: string, fn: Function) => inst.handlers.set(event, [...(inst.handlers.get(event) ?? []), fn]),
      events: { on: bus.on, emit: bus.emit },
      registerCommand: (command: string, spec: any) => inst.commands.set(command, spec),
      registerTool: (tool: any) => inst.tools.set(tool.name, tool),
      registerToolRenderer: (fn: any) => inst.resolvers.push(fn),
      registerEntryRenderer: () => {},
      appendEntry: () => {},
      getThinkingLevel: () => "medium",
    };
    for (const mod of modules) mod.default(inst.pi);
    return inst;
  }
  const emit = (inst: Instance, event: string, payload: unknown = {}) => {
    for (const fn of inst.handlers.get(event) ?? []) {
      try {
        fn(payload, ctx);
      } catch (error) {
        loop.errors.push(`${event}: ${(error as Error).stack?.split("\n").slice(0, 3).join(" | ")}`);
      }
    }
  };
  const handlerCount = (inst: Instance) => [...inst.handlers.values()].reduce((n, list) => n + list.length, 0);
  const start = (inst: Instance) => emit(inst, "session_start", { reason: "startup" });
  const shutdown = (inst: Instance) => {
    console.log(`SHUTDOWN ${Date.now()}`);
    emit(inst, "session_shutdown", {});
  };

  const text = (value: string) => ({ render: () => [value], invalidate() {} });
  /** pi redraws when a component joins the chat; the harness does the same, as a "harness" call. */
  const mount = <T extends { render(width: number): unknown }>(component: T): T => {
    mounted.add(component);
    tui.requestRender();
    return component;
  };
  const subagentBase = { renderCall: () => text("subagents run delegate"), renderResult: (result: any) => text(`started ${result.details?.wid}`) };
  const rendererFor = (inst: Instance, tool: string) =>
    inst.resolvers.reduceRight((next, resolver) => () => resolver(tool, next), () => (tool === "subagents" ? subagentBase : undefined))();
  let callSeq = 0;
  const TOOLS = [["bash", { command: "npm test" }], ["read", { path: "/tmp/a.ts" }], ["edit", { path: "/tmp/b.ts" }], ["grep", { pattern: "foo", path: "/tmp" }]] as const;
  type Call = { id: string; name: string; context: any; renderer: any; view: any };
  function startTool(inst: Instance, kind = 0, mountView = true): Call {
    const [toolName, args] = TOOLS[kind % TOOLS.length];
    const id = `call-${++callSeq}`;
    const message = { role: "assistant", content: [{ type: "toolCall", id, name: toolName, arguments: args }] };
    emit(inst, "message_start", { message: { role: "assistant", content: [] } });
    emit(inst, "message_update", { message });
    emit(inst, "message_end", { message });
    const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, lastComponent: undefined, invalidate: () => tui.requestRender() };
    const renderer = rendererFor(inst, toolName);
    const view = renderer.renderCall(args, theme, context);
    if (mountView) mount(view);
    emit(inst, "tool_execution_start", { toolCallId: id, toolName, args });
    return { id, name: toolName, context, renderer, view };
  }
  function finishTool(inst: Instance, call: Call, output = "ok"): void {
    call.renderer.renderResult({ content: [{ type: "text", text: output }] }, { expanded: false, isPartial: false }, theme, { ...call.context, lastComponent: undefined, durationMs: 1200 });
    emit(inst, "tool_execution_end", { toolCallId: call.id, toolName: call.name, isError: false, durationMs: 1200 });
  }
  function startThinking() {
    const message = { role: "assistant", content: [{ type: "thinking", thinking: "Weighing the options" }] };
    const component = new AssistantMessageComponent(message, true);
    component.updateContent(message, true);
    return mount(component);
  }
  const endThinking = (component: any) => component.updateContent({ role: "assistant", content: [{ type: "thinking", thinking: "Weighing the options" }, { type: "text", text: "Done." }] }, false);
  function startQueued() {
    return mount(new TruncatedText("Follow-up: run the tests again", 1, 0));
  }
  function sendUserMessage(inst: Instance) {
    emit(inst, "input", { text: "Fix the build", source: "interactive" });
    return mount(new UserMessageComponent("Fix the build"));
  }
  const beginTurn = (inst: Instance) => (emit(inst, "before_agent_start", {}), emit(inst, "agent_start", {}));
  const endTurn = (inst: Instance) => (emit(inst, "agent_end", {}), emit(inst, "agent_settled", {}));
  const startAsk = (inst: Instance) => (emit(inst, "ui_prompt_start", { kind: "confirm", title: "Allow rm -rf build?" }), bus.emit("durable-subagents:activity", { asking: 1 }));
  const endAsk = (inst: Instance) => (emit(inst, "ui_prompt_end", {}), bus.emit("durable-subagents:activity", { asking: 0 }));
  const startCompaction = (inst: Instance) => emit(inst, "session_before_compact", { preparation: { tokensBefore: 120_000 }, reason: "threshold" });
  const endCompaction = (inst: Instance) => emit(inst, "session_compact", {});
  const plan = (inst: Instance, finished: boolean) =>
    inst.tools.get("update_plan").execute("plan-1", {
      steps: [
        { title: "Read the code", status: "done" },
        { title: "Write the fix", status: finished ? "done" : "in_progress" },
        { title: "Run the tests", status: finished ? "done" : "pending" },
      ],
    });
  function startSubagent(inst: Instance, wid = "wf-1"): Call {
    const id = `call-${++callSeq}`;
    const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, lastComponent: undefined, invalidate: () => tui.requestRender() };
    const renderer = rendererFor(inst, "subagents");
    const view = mount(renderer.renderCall({ action: "run", agent: "delegate", task: "List the files." }, theme, context));
    renderer.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, theme, context);
    return { id, name: "subagents", context, renderer, view };
  }
  const endSubagent = () => (writeWorkflow(true), bus.emit("durable-subagents:activity", { asking: 0 }));

  /** Listeners and widgets in place: taken before shutdown, so a zero after it means something. */
  const presence = () => ({
    widgetsSet: [...widgets.values()].filter((component) => component !== undefined).length,
    inputListeners: inputListeners.size,
    busListeners: bus.count(),
  });
  /** Under the default `list: "line"` the plan merges into pi's working message; /plan opens the list, which animates. */
  const openPlanList = (inst: Instance) => inst.commands.get("plan").handler("", ctx);
  const inspect = () => ({
    liveExtensionTimers: liveTimers(),
    activeTimeouts: activeTimeouts() - timersBaseline,
    prototypeChanges: prototypeChanges(),
    widgetsLeft: [...widgets].filter(([, component]) => component !== undefined).map(([widgetName]) => widgetName),
    inputListeners: inputListeners.size,
    busListeners: bus.count(),
  });
  const rate = (from: number, to: number) => {
    const calls = callsSince(from, to);
    const frames = loop.frames.filter((t) => t >= from && t < to).length;
    const seconds = (to - from) / 1000;
    return { requestRenderPerSecond: +(calls.length / seconds).toFixed(1), framesPerSecond: +(frames / seconds).toFixed(1), bySite: bySite(calls) };
  };
  const gcHeap = async () => {
    for (let i = 0; i < 4; i++) {
      (globalThis as { gc?: () => void }).gc?.();
      await sleep(20);
    }
    return process.memoryUsage().heapUsed;
  };
  const MB = (bytes: number) => +(bytes / 1048576).toFixed(2);
  const report = (result: unknown) => console.log(`RESULT ${JSON.stringify(result)}`);

  if (name === "A1") {
    const inst = await load(1);
    start(inst);
    const wrapped = prototypeChanges();
    beginTurn(inst);
    sendUserMessage(inst);
    const thinking = startThinking();
    await sleep(300);
    const calls = [startTool(inst, 0), startTool(inst, 1)];
    const queued = startQueued();
    startAsk(inst);
    startCompaction(inst);
    plan(inst, false);
    await openPlanList(inst);
    startSubagent(inst);
    await sleep(1000);
    const alive = { liveExtensionTimers: liveTimers(), ...presence(), ...rate(Date.now() - 500, Date.now()) };
    endThinking(thinking);
    for (const call of calls) finishTool(inst, call);
    mounted.delete(queued);
    endAsk(inst);
    endCompaction(inst);
    plan(inst, true);
    endSubagent();
    endTurn(inst);
    await sleep(300);
    const shutdownAt = Date.now();
    shutdown(inst);
    await sleep(500);
    const after = { ...inspect(), requestRenderAfterShutdown: bySite(callsSince(shutdownAt)) };
    stopLoop();
    report({ wrappedAfterLoad: wrapped, alive, after, errors: loop.errors });
    return;
  }

  if (name === "A2" || name === "A2-single" || name === "A2-control") {
    const cycles: unknown[] = [];
    const refs: { label: string; ref: WeakRef<object> }[] = [];
    let heapStart = 0;
    for (let n = 1; n <= 20; n++) {
      const loadId = name === "A2-single" ? 1 : n;
      if (name === "A2-control") {
        await importExtensions(loadId);
      } else {
        const inst = await load(loadId);
        start(inst);
        for (const proto of [UserMessageComponent.prototype, AssistantMessageComponent.prototype, TruncatedText.prototype]) refs.push({ label: `cycle ${n} render wrapper`, ref: new WeakRef(proto.render) });
        beginTurn(inst);
        sendUserMessage(inst);
        const thinking = startThinking();
        const call = startTool(inst, n);
        const queued = startQueued();
        await sleep(200);
        endThinking(thinking);
        finishTool(inst, call);
        mounted.delete(queued);
        endTurn(inst);
        await sleep(100);
        const before = presence();
        shutdown(inst);
        mounted.clear();
        cycles.push({
          cycle: n,
          before,
          handlers: handlerCount(inst),
          prototypeChanges: prototypeChanges().length,
          busListeners: bus.count(),
          inputListeners: inputListeners.size,
          liveExtensionTimers: liveTimers().length,
          widgetsLeft: [...widgets].filter(([, c]) => c !== undefined).length,
        });
      }
      await sleep(50);
      const heap = await gcHeap();
      if (n === 1) heapStart = heap;
      if (n === 20) cycles.push({ heapStartMB: MB(heapStart), heapEndMB: MB(heap), growthMB: MB(heap - heapStart) });
    }
    stopLoop();
    await gcHeap();
    const survivors = refs.filter((r) => r.ref.deref() !== undefined).map((r) => r.label);
    const factoriesAlive = widgetFactories.filter((r) => r.deref() !== undefined).length;
    report({ cycles, wrappersStillReachable: survivors.length, survivors, wrappersTracked: refs.length, widgetFactoriesStillReachable: factoriesAlive, widgetFactoriesTracked: widgetFactories.length, errors: loop.errors });
    return;
  }

  if (name === "A3") {
    // Each render pass has its own frozen time, 18 s after the last: a whole number of thinking-wave
    // (2 s) and queued-pulse (1.8 s) cycles, and past every 1.5 s "just sent" window of an earlier pass.
    let frozen = Date.now();
    const realNow = Date.now;
    const renderAll = () => {
      frozen += 18_000;
      const at = frozen;
      Date.now = () => at;
      try {
        const user = new UserMessageComponent("Fix the build").render(80);
        const thinkingMessage = { role: "assistant", content: [{ type: "thinking", thinking: "Weighing" }] };
        const assistant = new AssistantMessageComponent(thinkingMessage, true);
        assistant.updateContent(thinkingMessage, true);
        const thinking = assistant.render(80);
        const queued = new TruncatedText("Follow-up: run the tests again", 1, 0).render(80);
        return JSON.stringify({ user, thinking, queued });
      } finally {
        Date.now = realNow;
      }
    };
    const plain = renderAll();
    const first = await load(1);
    start(first);
    const once = renderAll();
    const second = await load(2);
    start(second);
    const twice = renderAll();
    const originals = ["user-message-bar:original-render", "thinking-line:original-render", "user-message-bar:original-queued-render"].map((key) => Symbol.for(key));
    const pointsAtPristine = [UserMessageComponent.prototype, AssistantMessageComponent.prototype, TruncatedText.prototype].map((proto, i) => proto[originals[i]] === pristine.get(proto)?.keys.get("render"));
    shutdown(first);
    const afterFirstShutdown = prototypeChanges();
    const sameAfterFirstShutdown = renderAll() === once;
    shutdown(second);
    await sleep(300);
    const after = inspect();
    stopLoop();
    report({ wrapsChangeOutput: plain !== once, sameOutputOnceAndTwice: once === twice, originalIsPiOwn: pointsAtPristine, afterFirstShutdown, sameAfterFirstShutdown, after, errors: loop.errors });
    return;
  }

  if (name.startsWith("A4:")) {
    const condition = name.slice(3);
    // "table": the five conditions the acceptance table names, together; "all" adds the overlay and the poll.
    const all = condition === "all";
    const five = all || condition === "table";
    const inst = await load(1);
    start(inst);
    beginTurn(inst);
    if (condition === "poll") writeWorkflow(false, 3000);
    if (five || condition === "tool") startTool(inst, 0);
    if (five || condition === "ask") startAsk(inst);
    if (five || condition === "queued") startQueued();
    if (five || condition === "thinking") startThinking();
    if (five || condition === "compaction") startCompaction(inst);
    if (all || condition === "poll") startSubagent(inst);
    if (all || condition === "overlay") {
      startTool(inst, 0);
      await sleep(50);
      void inst.commands.get("tool-calls").handler("", ctx);
    }
    await sleep(600);
    const before = Date.now();
    await sleep(200);
    const alive = { liveExtensionTimers: liveTimers(), ...presence(), requestRenderInLast200ms: callsSince(before).length };
    const shutdownAt = Date.now();
    shutdown(inst);
    await sleep(condition === "poll" || all ? 3500 : 500);
    const after = { ...inspect(), requestRenderAfterShutdown: bySite(callsSince(shutdownAt)) };
    stopLoop();
    report({ condition, alive, after, errors: loop.errors });
    return;
  }

  if (name === "A5") {
    const inst = await load(1);
    start(inst);
    beginTurn(inst);
    sendUserMessage(inst);
    const thinking = startThinking();
    const call = startTool(inst, 0);
    const queued = startQueued();
    startAsk(inst);
    startCompaction(inst);
    plan(inst, false);
    await openPlanList(inst);
    startSubagent(inst);
    await sleep(1500);
    const alive = liveTimers();
    endThinking(thinking);
    finishTool(inst, call);
    mounted.delete(queued);
    endAsk(inst);
    endCompaction(inst);
    plan(inst, true);
    endSubagent();
    endTurn(inst);
    const finishedAt = Date.now();
    await sleep(11_000);
    const after = callsSince(finishedAt);
    const offsets = after.map((c) => c.at - finishedAt);
    const windows = [0, 1000, 2000, 3000, 4000, 5000, 5500, 6000].map((startMs) => ({ fromMs: startMs, toMs: startMs + 5000, calls: offsets.filter((o) => o >= startMs && o < startMs + 5000).length }));
    const perSecond = Array.from({ length: 11 }, (_, s) => bySite(after.filter((c) => c.at - finishedAt >= s * 1000 && c.at - finishedAt < (s + 1) * 1000)));
    const lastBySite: Record<string, number> = {};
    for (const c of after) lastBySite[c.site] = c.at - finishedAt;
    const timersLeft = liveTimers();
    shutdown(inst);
    stopLoop();
    report({ aliveBeforeFinish: alive, lastCallMs: offsets.at(-1), windows, lastBySite, perSecond, timersLeftAt11s: timersLeft, errors: loop.errors });
    return;
  }

  if (name === "A6") {
    const inst = await load(1);
    start(inst);
    beginTurn(inst);
    startTool(inst, 0);
    startThinking();
    startSubagent(inst);
    startQueued();
    plan(inst, false);
    await openPlanList(inst);
    await sleep(1000);
    const from = Date.now();
    await sleep(3000);
    const measured = rate(from, Date.now());
    const alive = liveTimers();
    shutdown(inst);
    await sleep(200);
    stopLoop();
    report({ liveExtensionTimers: alive, ...measured, errors: loop.errors });
    return;
  }

  if (name === "A8") {
    const inst = await load(1);
    start(inst);
    const views: any[] = [];
    const heap: Record<number, number> = { 0: await gcHeap() };
    const OUTPUT = "line of output\n".repeat(20);
    for (let n = 0; n < 1000; n++) {
      if (n % 10 === 0) {
        if (n > 0) endTurn(inst);
        emit(inst, "message_start", { message: { role: "user", content: [{ type: "text", text: `prompt ${n}` }] } });
        beginTurn(inst);
      }
      const call = startTool(inst, n, false);
      views.push(call.view);
      call.view.render(120);
      // Every tenth call makes a nested call of its own, named "<parent id>/1" as pi names it.
      if (n % 10 === 5) {
        const nested = { toolCallId: `${call.id}/1`, parentToolCallId: call.id, toolName: "read", args: { path: "/tmp/c.ts" } };
        emit(inst, "tool_execution_start", nested);
        emit(inst, "tool_execution_end", { ...nested, isError: false, durationMs: 5 });
      }
      finishTool(inst, call, OUTPUT);
      call.view.render(120);
      if (n % 25 === 24) await sleep(1);
      if ((n + 1) % 250 === 0) heap[n + 1] = await gcHeap();
    }
    writeWorkflow(true);
    for (let n = 0; n < 10; n++) startSubagent(inst, `wf-a8-${n}`);
    endTurn(inst);
    await sleep(1500);
    for (const view of views) view.render(120);
    const sizes = () => {
      const bySiteSizes: Record<string, { live: number; entries: number; largest: number }> = {};
      for (const { ref, site } of trackedCollections) {
        const collection = ref.deref();
        if (!collection) continue;
        const entry = (bySiteSizes[site] ??= { live: 0, entries: 0, largest: 0 });
        entry.live++;
        entry.entries += collection.size;
        entry.largest = Math.max(entry.largest, collection.size);
      }
      return Object.fromEntries(Object.entries(bySiteSizes).filter(([, s]) => s.entries > 0 || s.live < 50));
    };
    await gcHeap();
    const afterCalls = sizes();
    const viewMaps = {
      views: views.length,
      distinctViews: new Set(views).size,
      firstDrawnTotal: views.reduce((n, v) => n + (v.firstDrawn?.size ?? 0), 0),
      firstDrawnLargest: Math.max(...views.map((v) => v.firstDrawn?.size ?? 0)),
      runningTextTotal: views.reduce((n, v) => n + (v.runningText?.size ?? 0), 0),
      runningTextLargest: Math.max(...views.map((v) => v.runningText?.size ?? 0)),
    };
    for (let n = 0; n < 1000; n++) new TruncatedText(`Follow-up: message ${n}`, 1, 0).render(120);
    const queuedJustAfter = sizes();
    await sleep(1600);
    new TruncatedText("Follow-up: one more", 1, 0).render(120);
    const queuedLater = sizes();
    start(inst);
    await gcHeap();
    const afterSessionStart = sizes();
    shutdown(inst);
    stopLoop();
    report({
      heapMB: Object.fromEntries(Object.entries(heap).map(([k, v]) => [k, MB(v)])),
      heapPerCallKB: +((heap[1000] - heap[250]) / 750 / 1024).toFixed(2),
      viewMaps,
      afterCalls,
      queuedJustAfter: Object.fromEntries(Object.entries(queuedJustAfter).filter(([site]) => site.includes("user-message-bar"))),
      queuedLater: Object.fromEntries(Object.entries(queuedLater).filter(([site]) => site.includes("user-message-bar"))),
      afterSessionStart,
      errors: loop.errors,
    });
    return;
  }

  report({ error: `unknown case ${name}` });
}
