#!/bin/zsh
# Install pi-tatui the way a stranger would, into an empty agent folder on stock pi (no pi-spark,
# no pi-durable-subagents, no other package), and run real turns against a stand-in model.
#
# 1. npm pack, and check what the tarball holds (check_packed_imports.mjs).
# 2. npm install --offline in the unpacked copy: tui 0.2.0 comes from the npm cache, never the
#    registry. Without it in the cache this step fails; fetching it needs approval.
# 3. pi install into a fresh PI_CODING_AGENT_DIR; settings must name this package alone.
# 4. In a detached tmux session of its own (its own server socket), at 80 and 44 columns: pi loads the four extensions with no error,
#    a turn shows Thinking and Running tools on pi's own border, the tool row settles with ✓,
#    the screen holds still when idle, Esc mid-tool shows "Stopped by user", and no line is too
#    wide or shows a style code as text (check_screen.mjs).
# 5. The same turn at 60 columns with node_modules/tui removed: the rows draw without tui.
#
# Usage: zsh check_install.zsh   Needs tmux, pi and node. Everything lives under one mktemp folder;
# nothing in ~/.pi, the repo or npm changes. Exits 1 at the first failure.
set -euo pipefail
here=${0:A:h}
package=${here:h:h}
tmp=$(mktemp -d /tmp/pi-tatui-install.XXXX)
print "work folder: $tmp"

fail() { print -u2 "FAIL · $*"; exit 1 }

print "== pack"
(cd $package && npm pack --offline --pack-destination $tmp >/dev/null 2>&1)
mkdir $tmp/src
tar -xzf $tmp/pi-tatui-*.tgz -C $tmp/src --strip-components=1
node $here/check_packed_imports.mjs $tmp/src

print "== install tui from the npm cache"
(cd $tmp/src && npm install --offline --omit=peer --no-audit --no-fund >/dev/null 2>&1) || fail "tui 0.2.0 is not in the npm cache; fetching it reads the registry"
[[ $(node -p 'require(process.argv[1]).version' $tmp/src/node_modules/tui/package.json) == 0.2.0 ]] || fail "tui is not 0.2.0"

print "== pi install"
mkdir -p $tmp/agent $tmp/work
node $here/stub_model_server.mjs $tmp/port > $tmp/stub.log 2>&1 &
stub=$!
socket=pi-tatui-check-$$
trap 'kill $stub 2>/dev/null; tmux -L $socket kill-server 2>/dev/null' EXIT
for _ in {1..50}; do [[ -s $tmp/port ]] && break; sleep 0.1; done
print -r -- "{\"providers\":{\"stub\":{\"baseUrl\":\"http://127.0.0.1:$(<$tmp/port)/v1\",\"api\":\"openai-completions\",\"apiKey\":\"stub\",\"models\":[{\"id\":\"canned\",\"reasoning\":true}]}}}" > $tmp/agent/models.json
PI_CODING_AGENT_DIR=$tmp/agent PI_OFFLINE=1 pi install $tmp/src >/dev/null
packages=$(node -p 'JSON.stringify(require(process.argv[1]).packages)' $tmp/agent/settings.json)
[[ $packages == '["../src"]' ]] || fail "settings.json names $packages, not this package alone"
print "ok · settings.json names only this package: $packages"

# One pi session at `cols` columns; `name` labels its captures.
run_pi() {
  local name=$1 cols=$2
  local shot=$tmp/$name
  tmux -L $socket -f /dev/null new-session -d -s $name -x $cols -y 30 -c $tmp/work \
    "env PI_CODING_AGENT_DIR=$tmp/agent PI_OFFLINE=1 pi --model stub/canned"
  # The visible screen and its scrollback, wrapped lines joined.
  screen() { tmux -L $socket capture-pane -p -J -S - -t $name }
  # The footer can draw before the startup listing does, so wait for the listing on the first start.
  local ready=canned
  [[ $name == wide ]] && ready='\[Extensions\]'
  for _ in {1..100}; do screen > $shot-start.txt; grep -q "$ready" $shot-start.txt && break; sleep 0.2; done
  sleep 1
  screen > $shot-start.txt
  # pi lists the extensions on the first start only; later starts prove them by the rows they draw.
  if [[ $name == wide ]]; then
    grep -q "compact-tool-rows, rare-states.ts, subagent-status.ts, user-message-bar.ts" $shot-start.txt || fail "$name: the extensions did not load: $(cat $shot-start.txt)"
  fi
  ! grep -qiE "error|failed" $shot-start.txt || fail "$name: startup shows an error: $(grep -iE 'error|failed' $shot-start.txt)"

  tmux -L $socket send-keys -t $name 'run the check' Enter
  for i in {1..12}; do sleep 0.5; screen > $shot-turn-$i.txt; done
  sleep 1
  tmux -L $socket capture-pane -p -e -t $name > $shot-idle-a.vt
  sleep 2
  tmux -L $socket capture-pane -p -e -t $name > $shot-idle-b.vt
  screen > $shot-idle.txt
  grep -q "Thinking" $shot-turn-*.txt || fail "$name: no Thinking on pi's border"
  grep -q "Running tools" $shot-turn-*.txt || fail "$name: no Running tools on pi's border"
  # pi-tatui's compact row: a ✓, the verb in its column, the command. Stock pi draws none of it.
  grep -qE "✓ run +sleep 2; echo done" $shot-idle.txt || fail "$name: no compact tool row settled with ✓"
  grep -q "printed done" $shot-idle.txt || fail "$name: the reply did not arrive"
  cmp -s $shot-idle-a.vt $shot-idle-b.vt || fail "$name: the screen changed while idle"

  tmux -L $socket send-keys -t $name 'run the slow check' Enter
  sleep 3.5
  tmux -L $socket send-keys -t $name Escape
  sleep 1.5
  screen > $shot-stopped.txt
  grep -q "Stopped by user" $shot-stopped.txt || fail "$name: Esc did not show Stopped by user"

  node $here/check_screen.mjs $cols $shot-turn-*.txt $shot-idle.txt $shot-stopped.txt
  tmux -L $socket send-keys -t $name '/quit' Enter
  sleep 1
  tmux -L $socket kill-session -t $name 2>/dev/null || true
  print "ok · $name: loads, thinks, runs a tool, settles, holds still, stops on Esc"
}

print "== live, with tui"
run_pi wide 80
run_pi narrow 44

print "== live, without tui"
rm -r $tmp/src/node_modules/tui
run_pi no-tui 60

print "ok · pi-tatui installs and runs on stock pi from $tmp"
