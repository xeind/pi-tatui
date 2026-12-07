#!/bin/zsh
# Record the README's demo: one turn of stock pi with pi-tatui, against the stand-in model in
# stub_model_server.mjs (thinking, three commands at once, a reply), in a detached tmux session at
# 80 by 20. Frames are tmux captures with their style codes, every 80 ms; render_terminal_frames.py
# turns them into docs/demo.gif. Nothing is uploaded; the work folder is a mktemp folder.
#
# Usage: zsh record_readme_demo.zsh   Needs tmux, pi, node and python3 with Pillow.
set -euo pipefail
here=${0:A:h}
package=${here:h:h}
# The real path (/private/tmp on macOS), so HOME below matches the working folder pi sees.
tmp=$(mktemp -d /tmp/pi-tatui-demo.XXXX)
tmp=${tmp:A}
socket=pi-tatui-demo-$$
# pi runs with HOME set to the work folder, so its footer shows ~/my-project, not a temporary path.
mkdir -p $tmp/agent $tmp/home/my-project $tmp/frames
print 'set -g extended-keys on\nset -g extended-keys-format csi-u' > $tmp/tmux.conf
node $here/stub_model_server.mjs $tmp/port > $tmp/stub.log 2>&1 &
stub=$!
trap 'kill $stub 2>/dev/null; tmux -L $socket kill-server 2>/dev/null' EXIT
for _ in {1..50}; do [[ -s $tmp/port ]] && break; sleep 0.1; done
print -r -- "{\"providers\":{\"stub\":{\"baseUrl\":\"http://127.0.0.1:$(<$tmp/port)/v1\",\"api\":\"openai-completions\",\"apiKey\":\"stub\",\"models\":[{\"id\":\"canned\",\"reasoning\":true}]}}}" > $tmp/agent/models.json
print -r -- "{\"packages\":[\"$package\"],\"quietStartup\":true}" > $tmp/agent/settings.json

tmux -L $socket -f $tmp/tmux.conf new-session -d -s demo -x 80 -y 20 -c $tmp/home/my-project \
  "env HOME=$tmp/home PI_CODING_AGENT_DIR=$tmp/agent PI_OFFLINE=1 pi --model stub/canned"
for _ in {1..100}; do tmux -L $socket capture-pane -p -t demo | grep -q canned && break; sleep 0.2; done
sleep 1

# Type the prompt a key at a time, as a person would, while frames are taken.
prompt="check the build and run the tests"
frame=0
shoot() {
  frame=$((frame + 1))
  tmux -L $socket capture-pane -p -e -t demo > $tmp/frames/$(printf %04d $frame).ans
}
for _ in {1..6}; do shoot; sleep 0.08; done
for (( i = 1; i <= ${#prompt}; i++ )); do
  tmux -L $socket send-keys -t demo -l -- "${prompt[i]}"
  shoot
  sleep 0.04
done
tmux -L $socket send-keys -t demo Enter
for _ in {1..110}; do shoot; sleep 0.08; done
tmux -L $socket send-keys -t demo '/quit' Enter

python3 -I $here/render_terminal_frames.py $tmp/frames 80 $package/docs/demo.gif
print "frames: $tmp/frames"
