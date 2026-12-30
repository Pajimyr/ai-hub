// Start the real backend with isolated data. No test-only HTTP routes or mock API.
import { spawn } from "node:child_process"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const directory = await mkdtemp(join(tmpdir(), "ai-hub-e2e-"))
const project = join(directory, "project")
await mkdir(project)
const now = Date.now()
await writeFile(join(directory, "token"), "fixture", { mode: 0o600 })
await writeFile(join(directory, "data.json"), JSON.stringify({
  version: 2,
  settings: { defaultProvider: "claude", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" },
  projects: [{ id: "project-1", name: "ai-hub", path: project, createdAt: now }],
  threads: [{
    id: "thread-1", title: "Původní konverzace", provider: "claude", model: "demo-fast", mode: "ask", projectId: "project-1",
    cwd: project, createdAt: now, updatedAt: now, lastVisitedAt: now + 1000,
    messages: [
      { id: "user-1", role: "user", text: "Zachovej vzhled a funkcionalitu.", createdAt: now, status: "done" },
      { id: "answer-1", role: "assistant", text: "Hotovo. **Původní vzhled** zůstává.\n\n- Markdown\n- Přílohy a zkratky\n\n```ts\nconst ready = true\n```", createdAt: now, status: "done", durationMs: 1200, usage: { input: 120, cached: 10, output: 80 } }
    ]
  }]
}), { mode: 0o600 })
const server = spawn(process.execPath, ["--import", "tsx", "--import", "./test/e2e/fixtures/runtime.ts", "dist/web/server.js"], {
  stdio: "inherit",
  env: { ...process.env, AI_HUB_DEFAULT_RELAYS: "[]", AI_HUB_ALLOW_LOCAL_PLUGINS: "1", AI_HUB_DATA: directory, PORT: "5180", HOSTNAME: "127.0.0.1", NODE_ENV: "production", AI_HUB_WEB_ROOT: join(process.cwd(), "dist/web/public") }
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal))
server.on("exit", async (code) => {
  await rm(directory, { recursive: true, force: true })
  process.exitCode = code ?? 1
})
