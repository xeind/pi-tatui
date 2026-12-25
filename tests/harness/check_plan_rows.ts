// The plan checklist above the editor, drawn by plan-steps.ts on a fake pi and a fake clock. Each case
// drives update_plan calls and checks the rendered rows; any failed case exits 1. Last, it times the
// list's render while a step runs and fails if the 95th percentile reaches 8 ms.
// Run, from this folder: node --import ./register.mjs check_plan_rows.ts [--print]
import { PI_THEME } from "./pi-release.mjs";
import { visibleWidth } from "@earendil-works/pi-tui";
import { applyPlanSettings, registerPlanSteps } from "../../compact-tool-rows/plan-steps.ts";
import { DEFAULT_PLAN_SETTINGS, type PlanStep } from "../../compact-tool-rows/plan-format.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 5_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");

type Widget = { render(width: number): string[] };
type Handler = (event: unknown, ctx: unknown) => void;

/** A fresh plan checklist on a fake pi, on a session branch: send it events, call update_plan, run /plan, draw it. */
function start(branch: object[] = []) {
  const handlers = new Map<string, Handler[]>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  let tool: { execute(id: string, params: unknown): Promise<unknown>; renderCall(args: unknown, theme: unknown, context: object): Widget } | undefined;
  let widget: Widget | undefined;
  const ui = {
    setWidget: (_key: string, factory: ((tui: unknown, theme: unknown) => Widget) | undefined) => {
      widget = factory?.({ requestRender: () => {}, terminal: { rows: 40 } }, theme);
    },
    notify: () => {},
  };
  const ctx = { hasUI: true, ui, sessionManager: { getBranch: () => branch } };
  registerPlanSteps({
    on: (name: string, handler: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    registerCommand: (name: string, spec: never) => commands.set(name, spec),
    registerTool: (spec: never) => (tool = spec),
  } as never);
  const send = (name: string, event: unknown = {}) => handlers.get(name)?.forEach((handler) => handler(event, ctx));
  send("session_start");
  return {
    send,
    plan: (steps: PlanStep[]) => tool?.execute("plan", { steps }),
    drawCall: (steps: PlanStep[]) => tool?.renderCall({ steps }, theme, { expanded: true, outputPad: 1 }).render(80) ?? [],
    command: (name: string) => commands.get(name)?.handler("", ctx),
    draw: (width: number) => widget?.render(width) ?? [],
    stop: () => send("session_shutdown"),
  };
}

const list = (statuses: string): PlanStep[] =>
  [...statuses].map((letter, index) => ({
    title: ["Read the brief", "Write the failing test", "Change the code", "Run the checks"][index] ?? `Step ${index + 1}`,
    status: ({ d: "done", i: "in_progress", p: "pending", f: "failed", s: "skipped" } as const)[letter as "d"],
  }));

/** The text colour and faint in force at the last `text` of a line; "absent" when the line lacks it. */
function codesAt(line: string, text: string): string {
  if (!line.includes(text)) return "absent";
  let fg = "default";
  let faint = false;
  for (const [, code] of line.slice(0, line.lastIndexOf(text)).matchAll(/\x1b\[([0-9;]*)m/g)) {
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
const plain = (line: string) => line.replace(/\x1b\[[0-9;]*m/g, "");
const DIM = codesAt(theme.fg("dim", "x"), "x");
const SUCCESS = codesAt(theme.fg("success", "x"), "x");

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` · ${detail}`}`);
  if (!ok) failures++;
}

// Case: a finished step keeps how long it ran, dim, at the right edge (active-step-timer).
{
  const plan = start();
  plan.send("agent_start");
  await plan.command("plan");
  await plan.plan(list("ipp"));
  clock += 12_000;
  await plan.plan(list("dip"));
  clock += 2_000;
  for (const width of [80, 40]) {
    const rows = plan.draw(width);
    if (print) rows.forEach((row) => console.log(`${width}: ${plain(row)}`));
    const done = rows[0] ?? "";
    check(`finished step shows 12s at the right edge (${width} cols)`, plain(done).endsWith(" 12s") && visibleWidth(done) === width, JSON.stringify(plain(done)));
    check(`finished step's duration is dim (${width} cols)`, codesAt(done, "12s") === DIM, `${codesAt(done, "12s")} not ${DIM}`);
    check(`active step keeps its live timer (${width} cols)`, plain(rows[1] ?? "").endsWith(" 2.0s"), JSON.stringify(plain(rows[1] ?? "")));
    check(`no row wider than ${width}`, rows.every((row) => visibleWidth(row) <= width), rows.map(visibleWidth).join(","));
  }
  plan.send("agent_end");
  check("finished step keeps its duration after the agent stops", plain(plan.draw(80)[0] ?? "").endsWith(" 12s"), JSON.stringify(plain(plan.draw(80)[0] ?? "")));
  plan.stop();
}

// Case: the one-line plan, agent stopped, names the next step dim at the right; a narrow row drops it (plan-inline-rail).
{
  const plan = start();
  plan.send("agent_start");
  await plan.plan(list("dipp"));
  plan.send("agent_end");
  for (const width of [80, 40, 20]) {
    const rows = plan.draw(width);
    if (print) rows.forEach((row) => console.log(`${width}: ${plain(row)}`));
    const row = rows[0] ?? "";
    check(`one-line plan is one row (${width} cols)`, rows.length === 1, `${rows.length} rows`);
    check(`no row wider than ${width}`, visibleWidth(row) <= width, `${visibleWidth(row)}`);
    check(`step in hand and its place stay whole (${width} cols)`, width < 40 || plain(row).includes("Write the failing test 2/4"), JSON.stringify(plain(row)));
    if (width === 80) {
      check("next step at the right edge (80 cols)", plain(row).endsWith("next: Change the code") && visibleWidth(row) === 80, JSON.stringify(plain(row)));
      check("next step is dim (80 cols)", codesAt(row, "next: Change the code") === DIM, `${codesAt(row, "next: Change the code")} not ${DIM}`);
    } else check(`next step left out when it does not fit (${width} cols)`, !plain(row).includes("next"), JSON.stringify(plain(row)));
  }
  await plan.plan(list("ddi"));
  check("no next step on the last one", !plain(plan.draw(80)[0] ?? "").includes("next"), JSON.stringify(plain(plan.draw(80)[0] ?? "")));
  plan.stop();
}

// Case: a step that finishes eases only its check mark to green; its title is dim at once (step-check-settle).
{
  const plan = start();
  plan.send("agent_start");
  await plan.command("plan");
  await plan.plan(list("ipp"));
  clock += 5_000;
  await plan.plan(list("dip"));
  const finishedAt = clock;
  for (const after of [20, 250, 700]) {
    clock = finishedAt + after;
    const row = plan.draw(80)[0] ?? "";
    if (print) console.log(`${after} ms: ${plain(row)}`);
    check(`finished step's title is dim at ${after} ms`, codesAt(row, "Read the brief") === DIM, `${codesAt(row, "Read the brief")} not ${DIM}`);
  }
  // Nightingale's green is a palette code, which cannot blend: the mark lands as the bright full cell, then turns green.
  clock = finishedAt + 20;
  const landing = codesAt(plan.draw(80)[0] ?? "", "⣿");
  check("check mark lands bright at 20 ms", landing !== "absent" && landing !== SUCCESS && landing !== DIM, landing);
  clock = finishedAt + 700;
  check("check mark rests green after the settle", codesAt(plan.draw(80)[0] ?? "", "✓") === SUCCESS, `${codesAt(plan.draw(80)[0] ?? "", "✓")} not ${SUCCESS}`);
  plan.stop();
}

// Case: a plan that gains steps shows "+2 steps" beside its place; the tag lands, settles to dim and leaves at the next update (plan-revision-tag).
{
  const plan = start();
  plan.send("agent_start");
  await plan.plan(list("ipp"));
  clock += 3_000;
  await plan.plan(list("dippp"));
  const revisedAt = clock;
  plan.send("agent_end");
  clock = revisedAt + 20;
  const landing = plan.draw(80)[0] ?? "";
  if (print) console.log(`20 ms: ${plain(landing)}`);
  check("tag beside the place", plain(landing).includes("2/5 +2 steps"), JSON.stringify(plain(landing)));
  check("tag lands bright at 20 ms", !["absent", DIM].includes(codesAt(landing, "+2 steps")), codesAt(landing, "+2 steps"));
  clock = revisedAt + 700;
  const settled = plan.draw(80)[0] ?? "";
  if (print) console.log(`700 ms: ${plain(settled)}`);
  check("tag settles to dim", codesAt(settled, "+2 steps") === DIM, `${codesAt(settled, "+2 steps")} not ${DIM}`);
  check("row with the tag fits 80 columns", visibleWidth(settled) <= 80, `${visibleWidth(settled)}`);
  plan.send("agent_start");
  await plan.plan(list("ddipp"));
  check("tag leaves at the next update", !plain(plan.draw(80)[0] ?? "").includes("steps"), JSON.stringify(plain(plan.draw(80)[0] ?? "")));
  plan.stop();
}

// Case: a title's control codes, line breaks and tabs never reach the terminal: live, saved, and in the expanded call.
{
  const steps: PlanStep[] = [{ title: "Read\x1b]52;c;QQ==\x07\r\n\tthe\x1b[2J brief", status: "in_progress" }];
  const plan = start();
  await plan.plan(steps);
  const saved = start([{ type: "message", message: { role: "toolResult", toolName: "update_plan", details: { steps } } }]);
  for (const [name, rows] of [["plan", plan.draw(80)], ["saved plan", saved.draw(80)], ["expanded call", plan.drawCall(steps)]] as const) {
    const drawn = rows.map(plain);
    check(`${name}: a title draws as clean text on one row`, drawn.some((row) => row.includes("Read the brief")) && !drawn.some((row) => /[\x00-\x1f\x7f-\x9f]/.test(row)), JSON.stringify(drawn));
  }
  plan.stop();
  saved.stop();
}

// The window's last row reads "+1 more step" for one step.
{
  const plan = start();
  await plan.command("plan");
  await plan.plan(list("ddddddddddippp"));
  check("two steps left over read as steps", plan.draw(80).map(plain).at(-1)?.trim() === "+2 more steps", JSON.stringify(plan.draw(80).map(plain)));
  await plan.plan(list("dddddddddddipp"));
  check("one step left over reads as a step", plan.draw(80).map(plain).at(-1)?.trim() === "+1 more step", JSON.stringify(plan.draw(80).map(plain)));
  plan.stop();
}

// plan.list changed in /tatui while the agent runs: the plan moves at once, not at its next event.
{
  const plan = start();
  plan.send("agent_start");
  await plan.plan(list("ddip"));
  check("a one-line plan draws no row while the agent runs", plan.draw(80).length === 0, JSON.stringify(plan.draw(80).map(plain)));
  applyPlanSettings({ ...DEFAULT_PLAN_SETTINGS, list: "steps" });
  check("the list appears as plan.list turns to steps", plan.draw(80).length >= 4, JSON.stringify(plan.draw(80).map(plain)));
  applyPlanSettings(DEFAULT_PLAN_SETTINGS);
  check("the list goes as plan.list turns to line", plan.draw(80).length === 0, JSON.stringify(plan.draw(80).map(plain)));
  plan.stop();
}

// Frame cost: the list while a step runs, with the header on, drawn 1000 times 16 ms apart.
{
  const plan = start();
  plan.send("agent_start");
  await plan.command("plan");
  await plan.plan(list("ddip"));
  const times: number[] = [];
  for (let frame = 0; frame < 1_000; frame++) {
    clock += 16;
    const begin = performance.now();
    plan.draw(80);
    times.push(performance.now() - begin);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  check(`frame cost p95 ${p95.toFixed(3)} ms < 8 ms`, p95 < 8, `${p95.toFixed(3)} ms`);
  plan.stop();
}

console.log(failures ? `${failures} plan row checks failed` : "plan row checks passed");
process.exit(failures ? 1 : 0);
