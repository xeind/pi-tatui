#!/bin/zsh
# Install pi-tatui the way a stranger would, into an empty agent folder on stock pi (no pi-spark,
# no pi-durable-subagents, no other package), and run real turns against a stand-in model.
#
# 1. npm pack, and check what the tarball holds (check_packed_imports.mjs).
# 2. npm install --offline in the unpacked copy, with the arguments pi uses for a git install. tui
#    0.2.0 is an optional dependency, so npm skips it without an error when the npm cache lacks it;
#    the check then installs the repo's own copy (node_modules/tui, from npm install) and never reads the
#    registry.
# 3. pi install into a fresh PI_CODING_AGENT_DIR; settings must name this package alone.
# 4. In a detached tmux session of its own (its own server socket), at 80 and 44 columns: pi loads
#    the four extensions with no error, a turn shows Thinking and Running tools on pi's own border,
#    the tool row settles with ✓, the screen holds still when idle, Esc mid-tool shows "Stopped by
#    user", /tatui-status says tui loaded and no patch is off, and no line is too wide or shows a
#    style code as text (check_screen.mjs).
# 5. The same at 80 columns with PI_TATUI_SAFE=1: /tatui-status lists every patch off, and the
#    core still draws the turn.
# 6. A second unpacked copy with npm install --omit=optional, so tui is not installed at all, then
#    the same at 60 columns: /tatui-status says tui did not load, and the rows still draw.
# The four sessions run at the same time: they mostly wait. `wide` starts first, because
# pi lists the extensions on an agent folder's first start only.
#
# Usage: zsh check_install.zsh   Needs tmux, pi and node. Everything lives under one mktemp folder;
# nothing in ~/.pi, the repo or npm changes. Exits 1 if anything fails.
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
node -e 'const p = require(process.argv[1]); if (p.dependencies?.tui || p.optionalDependencies?.tui !== "0.2.0") process.exit(1)' $tmp/src/package.json || fail "tui is not an optional dependency pinned to 0.2.0"
npm_install=(install --offline --omit=dev --legacy-peer-deps --no-audit --no-fund)
(cd $tmp/src && npm $npm_install >/dev/null 2>&1) || fail "npm install failed in the unpacked copy"
if [[ ! -e $tmp/src/node_modules/tui ]]; then
  print "tui 0.2.0 is not in the npm cache: installing the repo's copy, not reading the registry"
  # --ignore-scripts: tui's prepack rebuilds it from sources an installed copy does not have.
  (cd $package/node_modules/tui && npm pack --offline --ignore-scripts --pack-destination $tmp >/dev/null 2>&1) || fail "could not pack the repo's tui"
  (cd $tmp/src && npm $npm_install --no-save $tmp/tui-0.2.0.tgz >/dev/null 2>&1) || fail "could not install the repo's tui"
fi
[[ $(node -p 'require(process.argv[1]).version' $tmp/src/node_modules/tui/package.json) == 0.2.0 ]] || fail "tui is not 0.2.0"

print "== pi install"
mkdir -p $tmp/agent $tmp/work
# The tmux settings pi asks for, so its startup shows no tmux warning.
print 'set -g extended-keys on\nset -g extended-keys-format csi-u' > $tmp/tmux.conf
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

# One pi session at `cols` columns; `name` labels its captures. `mode` is normal, safe
# (PI_TATUI_SAFE=1) or no-tui, and decides what /tatui-status must say.
run_pi() {
  local name=$1 cols=$2 mode=$3 agent_dir=$4
  local shot=$tmp/$name
  local safe=0
  [[ $mode == safe ]] && safe=1
  # 40 rows: pi's full screen keeps no scrollback, and /tatui-status with pi's editor and footer
  # takes 31; the header it is known by must stay on screen.
  tmux -L $socket -f $tmp/tmux.conf new-session -d -s $name -x $cols -y 40 -c $tmp/work \
    "env PI_CODING_AGENT_DIR=$agent_dir PI_OFFLINE=1 PI_TATUI_SAFE=$safe pi --model stub/canned"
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
  touch $shot-started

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

  tmux -L $socket send-keys -t $name '/tatui-status' Enter
  sleep 1.5
  screen > $shot-status.txt
  grep -q "pi-tatui patches of pi" $shot-status.txt || fail "$name: /tatui-status did not answer"
  case $mode in
    normal) ! grep -q " off (" $shot-status.txt || fail "$name: a patch is off: $(grep ' off (' $shot-status.txt)"
            grep -qE "^ *tui .*: loaded" $shot-status.txt || fail "$name: tui did not load" ;;
    safe)   ! grep -qE " held| fell back" $shot-status.txt || fail "$name: PI_TATUI_SAFE=1 left a patch on: $(grep -E ' held| fell back' $shot-status.txt)"
            (( $(grep -c "off (PI_TATUI_SAFE=1)" $shot-status.txt) >= 8 )) || fail "$name: not every patch says off (PI_TATUI_SAFE=1)" ;;
    no-tui) grep -q "did not load" $shot-status.txt || fail "$name: /tatui-status says tui loaded" ;;
  esac

  node $here/check_screen.mjs $cols $shot-turn-*.txt $shot-idle.txt $shot-stopped.txt
  tmux -L $socket send-keys -t $name '/quit' Enter
  sleep 1
  tmux -L $socket kill-session -t $name 2>/dev/null || true
  print "ok · $name ($mode): loads, thinks, runs a tool, settles, holds still, stops on Esc"
}

print "== live: with tui at 80 and 44 columns, PI_TATUI_SAFE=1, and without the optional tui"
typeset -A session_pids
start_session() {
  run_pi "$@" > $tmp/$1.log 2>&1 &
  local pid=$!
  session_pids[$1]=$pid
}
start_session wide 80 normal $tmp/agent
while [[ ! -e $tmp/wide-started ]] && kill -0 $session_pids[wide] 2>/dev/null; do sleep 0.1; done
start_session narrow 44 normal $tmp/agent
start_session safe 80 safe $tmp/agent

mkdir -p $tmp/without-tui/src
tar -xzf $tmp/pi-tatui-*.tgz -C $tmp/without-tui/src --strip-components=1
(cd $tmp/without-tui/src && npm $npm_install --omit=optional >/dev/null 2>&1) || fail "npm install --omit=optional failed"
[[ ! -e $tmp/without-tui/src/node_modules/tui ]] || fail "tui was installed despite --omit=optional"
cp -R $tmp/agent $tmp/without-tui/agent
start_session no-tui 60 no-tui $tmp/without-tui/agent

failed=0
for name in wide narrow safe no-tui; do
  wait $session_pids[$name] || failed=1
  cat $tmp/$name.log
done
((failed == 0)) || exit 1

print "ok · pi-tatui installs and runs on stock pi from $tmp"
