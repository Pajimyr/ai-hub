const { rename, writeFile } = require("node:fs/promises")
const { join } = require("node:path")

// Ozone starts before application JavaScript. AppImages need the same early
// platform selection as the development launcher, including direct launches.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== "linux") return
  const executable = packager.appInfo.productFilename
  await rename(join(appOutDir, executable), join(appOutDir, `${executable}-bin`))
  await writeFile(join(appOutDir, executable), `#!/bin/sh
set -eu
app_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -n "\${DISPLAY:-}" ] && [ "\${ELECTRON_RUN_AS_NODE:-}" != "1" ]; then
  for argument in "$@"; do
    case "$argument" in
      --ozone-platform|--ozone-platform=*) exec "$app_dir/${executable}-bin" "$@" ;;
    esac
  done
  exec "$app_dir/${executable}-bin" --ozone-platform=x11 "$@"
fi
exec "$app_dir/${executable}-bin" "$@"
`, { mode: 0o755 })
}
