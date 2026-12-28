#!/usr/bin/env bash
# The pi extension turns pi's lifecycle events into pane states.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/tests/lib/tmux-test-lib.sh"

if [ "$(node -p 'Boolean(process.features.typescript)' 2>/dev/null || true)" != "true" ]; then
    echo "SKIP: pi extension (this node cannot run TypeScript; nix flake check covers it)"
    exit 0
fi

DRIVER="$ROOT_DIR/tests/lib/pi-extension.mjs"

failures="$(node "$DRIVER")" || fail "pi extension states: $failures"

# The extension finds agent-state.sh next to itself and reports for its pane.
trap cleanup_test_server EXIT
setup_test_server "pi-extension"
tmux_cmd run-shell "TMUX_PANE=$PANE node \"$DRIVER\" agent_start"
[ "$(get_env "TMUX_AGENT_PANE_${PANE}_STATE")" = "running" ] || fail "agent_start should set the pane running"
[ "$(get_env "TMUX_AGENT_PANE_${PANE}_AGENT")" = "pi" ] || fail "the pane's agent should be pi"
tmux_cmd run-shell "TMUX_PANE=$PANE node \"$DRIVER\" agent_start agent_settled"
[ "$(get_env "TMUX_AGENT_PANE_${PANE}_STATE")" = "done" ] || fail "agent_settled should set the pane done"

pass "pi extension event mapping, modes and pane state"
