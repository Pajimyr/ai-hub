#!/usr/bin/env bash
# Development fallback for hosts without Docker. State survives restarts.
set -euo pipefail

node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 24 || (major === 24 && minor < 20)) { console.error("Evolu relay requires Node >=24.20.0"); process.exit(1); }'

runtime_dir="${RELAY_DEV_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/ai-hub-evolu-relay-dev}"
mkdir -p "$runtime_dir"
chmod 700 "$runtime_dir"
installed_version="$(node -e 'try { console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version) } catch { process.stdout.write("") }' "$runtime_dir/node_modules/@evolu/relay/package.json")"
if [[ "$installed_version" != "4.3.7" ]]; then
  npm install --prefix "$runtime_dir" --ignore-scripts --no-audit --no-fund --save-exact @evolu/relay@4.3.7
fi

cd "$runtime_dir"
# The official runtime has no HOST environment setting. Restrict network
# exposure with a host firewall/VPN; prefer Compose's loopback mapping.
exec env PORT="${PORT:-4000}" EVOLU_RELAY_LOG_LEVEL="${EVOLU_RELAY_LOG_LEVEL:-info}" ./node_modules/.bin/evolu-relay
