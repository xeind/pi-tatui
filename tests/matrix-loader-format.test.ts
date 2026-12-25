import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GENERATIVE_LOADERS,
  LOADER_CELLS,
  LOADER_NAMES,
  SEMANTIC_LOADERS,
  actionLoader,
  agentLoader,
  generativeLoader,
  keyOffset,
  loaderCells,
  loaderNamed,
  parseLoaderSettings,
  toolLoader,
  CALM_LOADERS,
  LOADER_PACKS,
  PACK_LOADERS,
  PACK_PACE,
  packLoader,
} from "../compact-tool-rows/matrix-loader-format.ts";

const BRAILLE = /^[⠀-⣿]$/;

test("16 loaders: 12 with a job, 4 generative, each with a ramp of 3 or 4 tokens", () => {
  assert.equal(SEMANTIC_LOADERS.length, 12);
  assert.equal(GENERATIVE_LOADERS.length, 4);
  assert.equal(new Set(LOADER_NAMES).size, 16);
  for (const name of LOADER_NAMES) {
    const { ramp, job } = loaderNamed(name);
    assert.ok(ramp.length >= 3 && ramp.length <= 4, `${name} has ${ramp.length} stops`);
    assert.ok(job, `${name} has a job`);
    // Warning means "needs you" and error "failed": only the asking and failed loaders carry them.
    if (name !== "heartbeat" && name !== "beacon") assert.ok(!ramp.includes("warning") && !ramp.includes("error"), `${name} is a working loader: ${ramp}`);
  }
});

test("every loader draws braille cells only, at both sizes, and moves over time", () => {
  for (const name of LOADER_NAMES) {
    for (const size of ["inline", "badge"] as const) {
      const { columns, rows } = LOADER_CELLS[size];
      const films = new Set<string>();
      for (let t = 0; t < 4; t += 0.1) {
        const cells = loaderCells(name, t, size);
        assert.equal(cells.length, rows);
        for (const row of cells) {
          assert.equal(row.length, columns);
          for (const { glyph, energy } of row) {
            assert.match(glyph, BRAILLE, `${name} ${size} drew ${JSON.stringify(glyph)}`);
            assert.ok(energy >= 0 && energy <= 1);
          }
        }
        // A flash (beacon) keeps its dots and changes its light, so the energy counts as motion too.
        films.add(cells.flat().map((cell) => `${cell.glyph}${cell.energy.toFixed(1)}`).join(""));
      }
      assert.ok(films.size > 3, `${name} ${size} moves: ${films.size} frames`);
    }
  }
});

test("each action the tree reads maps to its documented loader", () => {
  const cases: [string | undefined, string | undefined][] = [
    ["reading auth.ts", "radar-sweep"],
    ["editing auth.ts", "weave"],
    ["running npm test", "equalizer"],
    ["running node --test tests/a.test.ts", "equalizer"],
    ["running npm run build", "forge"],
    ["running tsc -p .", "forge"],
    ["running git commit -m x", "commit-rail"],
    ["running git push origin main", "commit-rail"],
    ["running git diff HEAD", "diff-shift"],
    ["running rg -n foo", "scanner"],
    ["running grep", "scanner"],
    ["running mcp__fff__grep", "scanner"],
    ["running web_explore", "scanner"],
    ["running cat package.json", "radar-sweep"],
    ["running subagents", "orbit"],
    ["running sleep 20", "cascade"],
    ["running CI=1 npx vitest run", "equalizer"],
    ["running git status && python3 -m pytest tests", "equalizer"],
    ["running zsh tests/run_checks.zsh", "equalizer"],
    ["running node_modules/.bin/tsc -p .", "forge"],
    ["running if npm test; then echo ok; fi", "equalizer"],
    ["running for i in 1 2; do npm test; done", "equalizer"],
    ["running ! npm test", "equalizer"],
    ["running env CI=1 npm test", "equalizer"],
    ["running pnpm exec vitest", "equalizer"],
    ["running yarn vitest", "equalizer"],
    ["running poetry run pytest", "equalizer"],
    ["running nice make", "forge"],
    ["running time -p make", "forge"],
    ["running sudo -u me make", "forge"],
    ["running xcrun swift build", "forge"],
    ["running cat jest.config.js", "radar-sweep"],
    ["running cat docs/pytest.md", "radar-sweep"],
    ["running rg -n 'npm test' README.md", "scanner"],
    ["running echo make it so", "cascade"],
    ["running webpack --mode production", "cascade"],
    ["running task build", "cascade"],
    ["thinking · last ran npm test", "prism"],
    ["thinking · read a.ts", "prism"],
    [undefined, undefined],
    ["", undefined],
  ];
  for (const [action, want] of cases) assert.equal(actionLoader(action), want, String(action));
});

test("states: asking beats, failed flashes, queued and plain work take the agent's own loader", () => {
  assert.equal(agentLoader("asking", "editing a.ts", "k"), "heartbeat");
  assert.equal(agentLoader("failed", undefined, "k"), "beacon");
  assert.equal(agentLoader("queued", undefined, "k"), generativeLoader("k"));
  assert.equal(agentLoader("working", undefined, "k"), generativeLoader("k"));
  assert.equal(agentLoader("working", "editing a.ts", "k"), "weave");
  assert.ok((GENERATIVE_LOADERS as readonly string[]).includes(generativeLoader("")));
  const picked = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(generativeLoader));
  assert.ok(picked.size >= 3, `ten keys spread over the generative loaders: ${[...picked]}`);
});

test("two keys on one loader start at different moments", () => {
  assert.notEqual(keyOffset("scout"), keyOffset("worker"));
  const frame = (key: string) => loaderCells("cascade", keyOffset(key)).flat().map((cell) => cell.glyph).join("");
  assert.notEqual(frame("scout"), frame("worker"));
});

test("tool rows: kind and verb pick the loader", () => {
  assert.equal(toolLoader("command", "test"), "equalizer");
  assert.equal(toolLoader("command", "build"), "forge");
  assert.equal(toolLoader("command", "push"), "commit-rail");
  assert.equal(toolLoader("command", "run", "rebase"), "commit-rail");
  assert.equal(toolLoader("edit", "edit"), "weave");
  assert.equal(toolLoader("file", "read"), "radar-sweep");
  assert.equal(toolLoader("search", "find"), "scanner");
  assert.equal(toolLoader("web", "fetch"), "scanner");
  assert.equal(toolLoader("command", "run"), "cascade");
});

test('"loaders" setting: matrix by default, wave on request, a bad value reported', () => {
  assert.deepEqual(parseLoaderSettings("{}"), { loaders: "matrix", pack: "semantic", problems: [] });
  assert.deepEqual(parseLoaderSettings('{"loaders":"wave"}'), { loaders: "wave", pack: "semantic", problems: [] });
  assert.equal(parseLoaderSettings('{"loaders":"dots"}').loaders, "matrix");
  assert.match(parseLoaderSettings('{"loaders":"dots"}').problems[0], /"loaders" must be one of "matrix", "wave"/);
  assert.deepEqual(parseLoaderSettings("not json"), { loaders: "matrix", pack: "semantic", problems: [] });
});

test('"loaderPack" setting: semantic by default, the others on request, a bad value reported', () => {
  for (const pack of LOADER_PACKS) assert.deepEqual(parseLoaderSettings(JSON.stringify({ loaderPack: pack })), { loaders: "matrix", pack, problems: [] });
  assert.equal(parseLoaderSettings('{"loaderPack":"loud"}').pack, "semantic");
  assert.match(parseLoaderSettings('{"loaderPack":"loud"}').problems[0], /"loaderPack" must be one of "semantic", "generative", "calm"/);
});

test("packs: semantic keeps the job's loader; generative and calm draw only their own, kept by key", () => {
  const keys = Array.from({ length: 200 }, (_, i) => `agent-${i}`);
  for (const name of LOADER_NAMES) assert.equal(packLoader("semantic", name, "k"), name);
  for (const pack of ["generative", "calm"] as const) {
    const drawn = new Set(keys.flatMap((key) => LOADER_NAMES.map((name) => packLoader(pack, name, key))));
    assert.deepEqual([...drawn].sort(), [...PACK_LOADERS[pack]].sort(), `${pack} draws ${[...drawn]}`);
    for (const key of keys) assert.equal(packLoader(pack, "equalizer", key), packLoader(pack, "weave", key), `${pack} changes ${key}'s loader with its job`);
  }
  // An agent with no job keeps the loader it had under semantic when the pack is generative.
  for (const key of keys) assert.equal(packLoader("generative", "weave", key), generativeLoader(key));
  assert.ok(CALM_LOADERS.every((name) => (GENERATIVE_LOADERS as readonly string[]).includes(name)));
  assert.equal(PACK_PACE.calm, 2);
});
