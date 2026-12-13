import { spawn } from "node:child_process"

const mode = process.argv[2] ?? "dev"
if (!["dev", "start"].includes(mode)) throw new Error(`Unknown web mode: ${mode}`)
if (mode === "dev") await import("./prepare-web-assets.mjs")
const args = mode === "start" ? [new URL("../dist/web/server.js", import.meta.url).pathname]
  : ["--import", "tsx", "--watch", new URL("../src/server/main.ts", import.meta.url).pathname]
const child = spawn(process.execPath, args, {
  stdio: "inherit",
  env: { ...process.env, HOSTNAME: process.env.AI_HUB_HOST ?? "127.0.0.1", PORT: process.env.PORT ?? "4317", NODE_ENV: mode === "start" ? "production" : "development" }
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.on("exit", (code) => { process.exitCode = code ?? 1 })
