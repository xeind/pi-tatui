#!/bin/zsh
# Before a pi update: does pi-tatui still hold on that pi? Headless, against a release already on
# disk: a version under ~/.pi/agent/install/releases/, or the node_modules folder of a temporary
# install (installing one is the user's call; this script installs nothing).
#
# It loads pi-tatui on that release in a temporary agent folder holding only the user's themes, so
# the user's settings change nothing,
# and reports each patch of pi's internals as held, fell back (pi draws its own, with the reason) or
# broken (a guard check failed: the patch could throw into pi). Then it runs check_pi_release.ts and
# tests/run_checks.zsh against the same release. Exit 0 only when nothing is broken and every check passes.
#
# Usage: check_pi_update.sh <version | node_modules path>      e.g. check_pi_update.sh 1.7.0
set -uo pipefail
harness=${0:A:h}
repo=${harness:h:h}
release=${1:?"usage: check_pi_update.sh <version | node_modules path>"}

if [[ $release == */* ]]; then pi_modules=$release; else pi_modules=$HOME/.pi/agent/install/releases/$release/node_modules; fi
if [[ ! -d $pi_modules/@earendil-works/pi-coding-agent ]]; then
  print "pi $release is not installed at $pi_modules. Installing it needs the user's yes; nothing was run."
  exit 2
fi

export PI_TATUI_PI_RELEASE=$release
export PI_CODING_AGENT_DIR=$(mktemp -d -t pi-update-check)
trap 'rm -rf $PI_CODING_AGENT_DIR' EXIT
# The tests draw with the user's themes (nightingale); settings such as pi-tatui.json stay out.
# -L: the themes folder may be a link (to dotfiles); copy what it points to.
[[ -d $HOME/.pi/agent/themes ]] && cp -RL $HOME/.pi/agent/themes $PI_CODING_AGENT_DIR/
cd $harness
failed=0

print "== patches on pi $release"
node --import ./register.mjs check_patch_guards.ts status || failed=1

print "\n== guards"
guards=$(node --import ./register.mjs check_patch_guards.ts 2>&1)
print -r -- $guards | tail -12
if [[ $guards != ok* && $guards != *$'\n'ok* ]]; then
  print "broken: a patch can throw into pi on $release, or the patch layer does not switch off (FAIL lines above)"
  failed=1
fi

print "\n== harness release"
node --import ./register.mjs check_pi_release.ts || failed=1

print "\n== run_checks.zsh"
if gtimeout 900 zsh $repo/tests/run_checks.zsh > $PI_CODING_AGENT_DIR/verify.log 2>&1; then
  print "ok · run_checks.zsh passes on pi $release"
else
  print "run_checks.zsh fails on pi $release; its last lines:"
  tail -15 $PI_CODING_AGENT_DIR/verify.log
  failed=1
fi

print "\n$([[ $failed == 0 ]] && print ok || print FAIL) · pi-tatui on pi $release"
exit $failed
