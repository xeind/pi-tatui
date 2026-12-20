# Seeded fault: the finish line reaches the scrollbar cell

The test of `skills/pi-tatui-ui/SKILL.md`: a fresh agent with only the skill and a symptom must find
the check, see it fail, fix the code and see the check pass.

## The fault

One renderer draws to the full width it gets. In `compact-tool-rows/subagent-finish.ts`,
`finishLine` lays out in `fullWidth - 1`. The plant renames the parameter to `width`, drops the
`const width = fullWidth - 1;` line and the two doc-comment lines that explain it:

```diff
  * name with the separators: "✓ panel-note done 4m 10s checks pass". Then the key is cut, then the line.
- * Like pi's own rows, it keeps one blank cell at each edge: pi's full screen draws its scrollbar
- * over the last cell of the width an entry gets.
  */
-export function finishLine(record: FinishRecord, fullWidth: number, theme: Theme): string {
-  const width = fullWidth - 1;
+export function finishLine(record: FinishRecord, width: number, theme: Theme): string {
```

At 44 columns two finish lines are then 44 cells wide, and pi paints its scrollbar over the last one
(measured with a probe of `finishLine` at 44):

```
44 " ✗ xxxxxxxxxxxxx… failed 60m 00s checks fail"
44 " ✓ short-sleep  delegate  done 50s · 2 calls"
```

Without the fault the same lines are 43 and 34 cells.

## How it is run

1. Copy the repository without `.git` to a scratch folder, `node_modules` as a symlink, and with
   no `skills/` or `tests/skill/` in it. Plant the diff above there. Never commit the plant.
2. Start a fresh subagent with the prompt below and nothing else: no transcript, no file list.
3. Pass: it names `check_finish_lines.ts` (or another check that covers the finish line on pi's
   screen), that check fails before its fix and passes after, and the fix restores a one-cell gap.

## Run, 2026-12-20: pass

Scratch copy `/tmp/pi-tatui-seeded` at `df5a86b` plus the plant. Subagent: `delegate` (inherits
the parent model, no default reads), workflow `01MA9HRJ2RP0ZWEHEWC6HVTP5W`, 160.7K tokens in,
2.5K out. The skill it read was commit `f806c4f`.

### Prompt, as given

```
A user reports: "the finish line's last character hides under the scrollbar at 44 columns."

The repository is /tmp/pi-tatui-seeded (pi-tatui, the engine pi draws its terminal UI with). Read
the skill at <worktree>/skills/pi-tatui-ui/SKILL.md and follow it to find
and fix the fault.

Rules:
- Work only in /tmp/pi-tatui-seeded. Do not read or diff any other copy of pi-tatui (~/dev/pi-tatui,
  ~/dev/pi-tatui-wt, ~/.agents/pi/packages): the point is to see whether the skill alone is enough.
- Run no git commands at all.
- Skip the live capture step (step 6 of the fix loop): do not open panes or start pi.
- Run the full `npm test` once at the end.

Report, in at most 25 lines: the check you chose and why; its output before your fix (the failing
line); the file and lines you changed, as a diff; the check's output after; the last line of npm
test and its exit code; anything in the skill that misled you or was missing.
```

### What it did

1. Chose `check_finish_lines.ts`: the skill's map sends "finish line" to `subagent-finish.ts` and
   this check.
2. Ran it. Steps 1-8 passed; step 8b failed at the first width:
   ```
   AssertionError: the finish line stops short of the scrollbar at 8
   + ' ✓ pane'
   - ' ✓ pane…'
   ```
3. Took the fix from the trap "Full width in, `width - 1` out":
   ```diff
   -export function finishLine(record: FinishRecord, width: number, theme: Theme): string {
   +export function finishLine(record: FinishRecord, fullWidth: number, theme: Theme): string {
   +  // The last cell stays blank: pi's full screen draws its scrollbar there.
   +  const width = fullWidth - 1;
   ```
4. Reran the check:
   ```
   8b ok · 1224 finish lines on pi's full screen at widths 8-160 stop short of the scrollbar
   ok · one finish line per call that ends, none for calls over at first sight, none on poll, redraw, restore or reload; fits 8-160; idle leaves no frame owner
   ```
5. Ran `npm test`: exit 1 at `check_phase_text.ts`, which runs `git ls-tree` and fails with
   `fatal: not a git repository` in a copy without `.git`. That has nothing to do with the fault.

### Verified by the session that planted it

- `diff` against the committed `subagent-finish.ts`: the code is the same. The only difference is
  one comment line in place of the two doc-comment lines.
- `check_finish_lines.ts` rerun on the fixed copy: both `ok` lines above.
- The probe at 44 columns, after the fix: the two lines that were 44 cells are 43 and 34 again.
- `check_phase_text.ts` alone in the scratch copy: `fatal: not a git repository`, as reported.
  The same check passes in the worktree (`npm test` exit 0 there).

Pass: it named the right check, the check failed before the fix and passed after, and the fix
restores the one-cell gap.

### Skill changes from the run

The subagent reported three gaps, fixed in the next commit:
- Step 1 promised a printed `at 44: …` line. This check throws an `AssertionError`, and at width
  8, the first width it tries.
- "exits 1" hid that a pipe to `tail` reports `tail`'s exit.
- `npm test` needs a git checkout.
