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
  settings: { defaultProvider: "demo", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" },
  projects: [{ id: "project-1", name: "ai-hub", path: project, createdAt: now }],
  threads: [{
    id: "thread-1", title: "Původní konverzace", provider: "demo", model: "demo-fast", mode: "ask", projectId: "project-1",
    cwd: project, createdAt: now, updatedAt: now, lastVisitedAt: now + 1000,
    messages: [
      { id: "user-1", role: "user", text: "Zachovej vzhled a funkcionalitu.", createdAt: now, status: "done" },
      { id: "answer-1", role: "assistant", text: "Hotovo. **Původní vzhled** zůstává.\n\n- Markdown\n- Přílohy a zkratky\n\n```ts\nconst ready = true\n```", createdAt: now, status: "done", durationMs: 1200, usage: { input: 120, cached: 10, output: 80 } }
    ]
  }]
}), { mode: 0o600 })
const server = spawn(process.execPath, ["scripts/web.mjs", "start"], {
  stdio: "inherit",
  env: { ...process.env, AI_HUB_DATA: directory, PORT: "5180" }
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal))
server.on("exit", async (code) => {
  await rm(directory, { recursive: true, force: true })
  process.exitCode = code ?? 1
})
