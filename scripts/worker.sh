#!/usr/bin/env bash
# Install/remove the standalone worker for the current Linux user.
set -euo pipefail
umask 077

app="$HOME/.local/lib/ai-hub-worker"
config="$HOME/.config/ai-hub-worker"
control="$HOME/.local/bin/ai-hub-worker"
unit="$HOME/.config/systemd/user/ai-hub-worker.service"
fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
Usage: bash worker.sh [install|install-command|uninstall|status|start|stop|restart|logs|--help]
After installation: ai-hub-worker status|start|stop|restart|logs|uninstall

Linux with a running systemd user manager, Git, npm and Node >=22.13 required.
Run as the user whose Claude/Codex login the worker should use, without sudo.
Install prompts on /dev/tty; environment variables also work for automation:
  AI_HUB_WORKER_DATABASE (sqlite or mysql; default: sqlite)
  AI_HUB_MYSQL_URL (required only for mysql)
  AI_HUB_WORKER_TOKEN (generated if omitted; paste it into AI Hub)
  AI_HUB_WORKER_HOST (default: 0.0.0.0), AI_HUB_WORKER_PORT (default: 4318)
  AI_HUB_WORKER_ROOTS (default: $HOME), AI_HUB_WORKSPACES (default: empty)
  AI_HUB_CAPACITY (default: 1), AI_HUB_WORKER_DATA (default: ~/.local/share/ai-hub-worker)
  AI_HUB_DATABASE_NAMESPACE, AI_HUB_WORKSPACE_ROOTS (optional)
  AI_HUB_WORKER_REF (default: main; Git branch, tag or commit)
Uninstall preserves worker data, MySQL records, projects and CLI logins.
HELP
}
case "${1:-install}" in
  --help|-h) usage; exit 0 ;;
  status|start|stop|restart)
    [[ $# -eq 1 ]] || fail 'Too many arguments.'
    exec systemctl --user "$1" ai-hub-worker.service ;;
  logs)
    [[ $# -eq 1 ]] || fail 'Too many arguments.'
    exec journalctl --user -u ai-hub-worker.service -f ;;
  install|install-command|uninstall) action="${1:-install}" ;;
  *) usage >&2; exit 1 ;;
esac
[[ $# -le 1 ]] || fail 'Too many arguments.'
[[ "$(uname -s)" == Linux ]] || fail 'This installer supports Linux with systemd.'
[[ "$EUID" != 0 ]] || fail 'Run as a regular user, without sudo.'
command -v systemctl >/dev/null || fail 'systemctl is required.'
systemctl --user show-environment >/dev/null || fail 'A running systemd user manager is required.'
install_command() {
  [[ ! -e "$control" && ! -L "$control" ]] || fail "Command already exists: $control"
  mkdir -p -- "$(dirname "$control")"
  cat >"$control" <<'CONTROL'
#!/usr/bin/env bash
# AI Hub worker control command, installed by scripts/worker.sh.
set -euo pipefail
case "${1:---help}" in
  status|start|stop|restart)
    [[ $# -eq 1 ]] || { echo 'Too many arguments.' >&2; exit 1; }
    exec systemctl --user "$1" ai-hub-worker.service ;;
  logs)
    [[ $# -eq 1 ]] || { echo 'Too many arguments.' >&2; exit 1; }
    exec journalctl --user -u ai-hub-worker.service -f ;;
  uninstall)
    [[ $# -eq 1 ]] || { echo 'Too many arguments.' >&2; exit 1; }
    exec bash "$HOME/.config/ai-hub-worker/uninstall" uninstall ;;
  --help|-h)
    echo 'Usage: ai-hub-worker status|start|stop|restart|logs|uninstall' ;;
  *) echo 'Usage: ai-hub-worker status|start|stop|restart|logs|uninstall' >&2; exit 1 ;;
esac
CONTROL
  {
    printf '#!/usr/bin/env bash\nset -euo pipefail\n'
    printf 'bash %q uninstall\n' "$app/scripts/worker.sh"
    printf 'rm -f -- %q\n' "$control"
  } >"$config/uninstall"
  chmod 700 "$config/uninstall"
  chmod 700 "$control"
  printf 'Control command: %s\n' "$control"
  # shellcheck disable=SC2016
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) printf '%s\n' 'Add the command to PATH: export PATH="$HOME/.local/bin:$PATH"' ;;
  esac
}
if [[ "$action" == install-command ]]; then
  [[ -f "$unit" && -f "$app/scripts/worker.sh" ]] || fail 'Install the worker first.'
  install_command
  exit 0
fi
if [[ "$action" == uninstall ]]; then
  if [[ -f "$unit" ]]; then
    systemctl --user disable --now ai-hub-worker.service
    rm -f -- "$unit"
    systemctl --user daemon-reload
  fi
  if [[ -f "$control" ]] && [[ "$(sed -n '2p' "$control")" == '# AI Hub worker control command, installed by scripts/worker.sh.' ]]; then
    rm -f -- "$control"
  fi
  rm -rf -- "$app" "$config"
  printf '%s\n' 'Worker uninstalled. Data, MySQL records and projects were preserved.'
  exit 0
fi
for tool in git node npm; do
  command -v "$tool" >/dev/null || fail "$tool is required; install it first."
done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22 || a===22 && b>=13 ? 0 : 1)' || fail 'Node >=22.13 is required.'
[[ ! -e "$app" && ! -e "$config" && ! -e "$unit" ]] || fail 'Worker already installed or a previous install is incomplete. Uninstall first; data will be preserved.'
[[ ! -e "$control" && ! -L "$control" ]] || fail "Command already exists: $control"
prompt() {
  local name="$1" label="$2" secret="${3:-}" value
  [[ -z "${!name:-}" ]] || return 0
  [[ -r /dev/tty ]] || fail "Set $name before running this script."
  printf '%s: ' "$label" >/dev/tty
  if [[ "$secret" == secret ]]; then
    IFS= read -rs value </dev/tty
    printf '\n' >/dev/tty
  else
    IFS= read -r value </dev/tty
  fi
  [[ -n "$value" ]] || fail "$name must not be empty."
  printf -v "$name" '%s' "$value"
}
if [[ -z "${AI_HUB_WORKER_DATABASE:-}" ]]; then
  [[ -r /dev/tty ]] || fail 'Set AI_HUB_WORKER_DATABASE=sqlite or mysql before running this script.'
  printf 'Worker database [sqlite/mysql] (default: sqlite): ' >/dev/tty
  IFS= read -r AI_HUB_WORKER_DATABASE </dev/tty
fi
case "${AI_HUB_WORKER_DATABASE,,}" in
  ''|sqlite|1)
    export AI_HUB_INSTALLATION=local
    unset AI_HUB_MYSQL_URL
    ;;
  mysql|2)
    export AI_HUB_INSTALLATION=self-hosted
    prompt AI_HUB_MYSQL_URL 'Worker MySQL URL (mysql://user:password@host/database)' secret
    export AI_HUB_MYSQL_URL
    node --input-type=module -e '
const db = new URL(process.env.AI_HUB_MYSQL_URL);
if (db.protocol !== "mysql:" || !db.hostname || db.pathname.length < 2) throw Error("Invalid MySQL URL");
' 2>/dev/null || fail 'Invalid MySQL URL.'
    ;;
  *) fail 'Worker database must be sqlite or mysql.' ;;
esac
AI_HUB_WORKER_TOKEN="${AI_HUB_WORKER_TOKEN:-$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')}"
AI_HUB_WORKER_HOST="${AI_HUB_WORKER_HOST:-0.0.0.0}"
AI_HUB_WORKER_PORT="${AI_HUB_WORKER_PORT:-4318}"
if ! [[ "$AI_HUB_WORKER_PORT" =~ ^[0-9]{1,5}$ ]] || (( 10#$AI_HUB_WORKER_PORT < 1 || 10#$AI_HUB_WORKER_PORT > 65535 )); then
  fail 'AI_HUB_WORKER_PORT must be 1 to 65535.'
fi
AI_HUB_CAPACITY="${AI_HUB_CAPACITY:-1}"
if ! [[ "$AI_HUB_CAPACITY" =~ ^[1-9][0-9]?$ ]] || (( AI_HUB_CAPACITY > 64 )); then
  fail 'AI_HUB_CAPACITY must be 1 to 64.'
fi
AI_HUB_WORKER_DATA="${AI_HUB_WORKER_DATA:-$HOME/.local/share/ai-hub-worker}"
AI_HUB_WORKER_ROOTS="${AI_HUB_WORKER_ROOTS:-$HOME}"
AI_HUB_WORKSPACES="${AI_HUB_WORKSPACES:-}"
[[ "$AI_HUB_WORKER_DATA" == /* ]] || fail 'AI_HUB_WORKER_DATA must be absolute.'
mkdir -p -- "$(dirname "$app")" "$config" "$(dirname "$unit")"
git clone --quiet https://github.com/Pajimyr/ai-hub.git "$app"
git -C "$app" checkout --quiet "${AI_HUB_WORKER_REF:-main}"
(cd "$app" && npm ci --omit=dev)
for name in AI_HUB_INSTALLATION AI_HUB_WORKER_HOST AI_HUB_WORKER_PORT AI_HUB_WORKER_TOKEN AI_HUB_MYSQL_URL AI_HUB_WORKER_DATA AI_HUB_WORKER_ROOTS AI_HUB_WORKSPACES AI_HUB_CAPACITY AI_HUB_DATABASE_NAMESPACE AI_HUB_WORKSPACE_ROOTS; do
  if [[ -v "$name" ]]; then printf 'export %s=%q\n' "$name" "${!name}"; fi
done >"$config/env"
# Capture CLI/runtime locations, including Node installed through nvm/fnm.
printf 'export PATH=%q\n' "$PATH" >>"$config/env"
{
  printf '#!/usr/bin/env bash\nset -euo pipefail\n'
  printf 'source %q\ncd %q\n' "$config/env" "$app"
  printf 'exec %q %q src/server/worker.ts\n' "$(command -v node)" "$app/node_modules/tsx/dist/cli.mjs"
} >"$config/run"
chmod 700 "$config/run"
# Escape systemd specifiers and quoted command-line characters.
runner="${config//\\/\\\\}/run"
runner="${runner//\"/\\\"}"
runner="${runner//%/%%}"
cat >"$unit" <<UNIT
[Unit]
Description=AI Hub worker
After=network-online.target

[Service]
ExecStart=/bin/bash "$runner"
Restart=on-failure
RestartSec=5
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=default.target
UNIT
install_command
systemctl --user daemon-reload
systemctl --user enable --now ai-hub-worker.service
printf '%s\n' \
  'Worker service installed. AI Hub connects to this device.' \
  "Listening: $AI_HUB_WORKER_HOST:$AI_HUB_WORKER_PORT (use this machine's reachable address in AI Hub)" \
  "Worker token: $AI_HUB_WORKER_TOKEN" \
  'In AI Hub, open Settings → Workers → Connect device and enter its address and this token.' \
  'Status: ai-hub-worker status' \
  'Logs: ai-hub-worker logs' \
  "To keep it running after logout and start at boot: sudo loginctl enable-linger \"\$USER\""
