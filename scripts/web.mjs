import { spawn } from "node:child_process"

const mode = process.argv[2] ?? "dev"
if (mode === "dev") await import("./prepare-web-assets.mjs")
const args = mode === "start" ? [new URL("../dist/web/server.js", import.meta.url).pathname] : [
  new URL(import.meta.resolve("next/dist/bin/next")).pathname,
  mode, "--hostname", "127.0.0.1", "--port", process.env.PORT ?? "4317",
  ...process.argv.slice(3)
]
const child = spawn(process.execPath, args, {
  stdio: "inherit",
  env: {
    ...process.env,
    HOSTNAME: "127.0.0.1",
    PORT: process.env.PORT ?? "4317",
    ...(mode === "start" ? { NODE_ENV: "production" } : {})
  }
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.on("exit", (code) => { process.exitCode = code ?? 1 })
