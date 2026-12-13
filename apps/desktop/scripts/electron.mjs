import { spawn } from "node:child_process"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
// Chromium initializes Ozone before main.cjs runs. Select the backend here,
// before spawning Electron, so a dropped Wayland connection cannot kill the UI.
// Honour explicit flags and leave Wayland-only sessions unchanged.
if (process.platform === "linux" && process.env.DISPLAY && !args.some(value => value === "--ozone-platform" || value.startsWith("--ozone-platform="))) {
  args.unshift("--ozone-platform=x11")
}
const child = spawn(require("electron"), args, { stdio: "inherit" })
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.once("error", error => { console.error(error.message); process.exitCode = 1 })
child.once("exit", (code, signal) => {
  if (signal) { process.removeAllListeners(signal); process.kill(process.pid, signal) }
  else process.exitCode = code ?? 1
})
