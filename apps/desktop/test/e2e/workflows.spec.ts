import { loginBrowser } from "./fixtures/onboarding.ts"
import { expect, test } from "@playwright/test"
import { spawn, execFileSync, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { createServer } from "node:net"
import { join, resolve } from "node:path"
import type { WorkflowState } from "../../src/shared/workflows.ts"

const stopWorker = async (worker: ChildProcess) => {
  if (worker.exitCode !== null || worker.signalCode !== null) return
  const stopped = once(worker, "exit")
  worker.kill("SIGTERM")
  const timer = setTimeout(() => worker.kill("SIGKILL"), 5000)
  try { await stopped } finally { clearTimeout(timer) }
}

test("installs a trusted Git plugin, selects main worker and executes native composition from manual, webhook and CRON triggers", async ({ page, request }) => {
  test.setTimeout(180_000)
  page.setDefaultTimeout(15_000)
  const directory = await mkdtemp(join(tmpdir(), "ai-hub-workflow-e2e-"))
  const repository = join(directory, "plugin")
  await cp(resolve("../../examples/workflow-plugin"), repository, { recursive: true })
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim()
  git("init", "--quiet")
  git("add", ".")
  git("-c", "user.name=AI Hub Test", "-c", "user.email=test@example.test", "commit", "--quiet", "-m", "Test plugin fixture")
  const pinned = git("rev-parse", "HEAD")
  await request.get("/api/login?token=fixture")
  const created = await request.post("/api/workspaces", { data: { name: "Workflow browser test", kind: "server" } })
  expect(created.ok()).toBe(true)
  const workspace = await created.json() as { id: string }
  const query = `?workspace=${workspace.id}`
  const action = async (data: Record<string, unknown>) => {
    const response = await request.post(`/api/workspaces/action${query}`, { data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json()
  }
  const probe = createServer().listen(0, "127.0.0.1")
  await once(probe, "listening")
  const port = (probe.address() as { port: number }).port
  await new Promise<void>(done => probe.close(() => done()))
  const registered = await action({ op: "worker", name: "Workflow browser worker", endpoint: `http://127.0.0.1:${port}`, token: "workflow-e2e" }) as { id: string }
  const workerId = registered.id
  await action({ op: "assign-worker", workerId })
  const signingState = await (await request.get(`/api/workspaces/workflows${query}`)).json() as WorkflowState
  let workerLog = ""
  const worker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], {
    cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, AI_HUB_DEFAULT_RELAYS: "[]", AI_HUB_WORKER_TOKEN: "workflow-e2e", AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: String(port), AI_HUB_WORKER_DATA: join(directory, "worker"), AI_HUB_WORKER_ROOTS: directory, AI_HUB_WORKSPACES: workspace.id, AI_HUB_ALLOW_LOCAL_PLUGINS: "1", AI_HUB_WORKFLOW_PUBLIC_KEY: signingState.signingKeys?.[workerId]?.publicKey, AI_HUB_PLUGIN_SOURCES: JSON.stringify([repository]) }
  })
  worker.stdout!.on("data", chunk => { workerLog += String(chunk) })
  worker.stderr!.on("data", chunk => { workerLog += String(chunk) })
  try {
    await expect.poll(() => workerLog.match(/AI Hub worker listening on 127\.0\.0\.1:(\d+)/)?.[1], { timeout: 20_000, message: "Real workflow worker starts" }).toBeTruthy()
    await expect.poll(async () => {
      const state = await (await request.get(`/api/workspaces${query}`)).json() as { workers: { id: string; workflowCapability?: number }[] }
      return state.workers.find(item => item.id === workerId)?.workflowCapability
    }, { timeout: 20_000 }).toBe(1)
    const errors: string[] = []
    page.on("pageerror", error => errors.push(error.message))
    await loginBrowser(page)
    await page.goto(`/${query}`)
    await page.getByRole("button", { name: "Nastavení", exact: true }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByRole("button", { name: "Automatizace", exact: true }).click()
    await dialog.getByRole("tab", { name: "Workflows", exact: true }).click()
    await dialog.getByLabel("Git repozitář pluginu", { exact: true }).fill(repository)
    const install = dialog.getByRole("button", { name: "Nainstalovat plugin", exact: true })
    await expect(install).toBeDisabled()
    await dialog.getByRole("checkbox", { name: "Důvěřuji tomuto repozitáři a povoluji spuštění jeho kódu na workeru.", exact: true }).check()
    await install.click()
    await expect(dialog.getByTitle(pinned, { exact: true })).toBeVisible({ timeout: 20_000 })
    await dialog.getByLabel("Worker pro workflow", { exact: true }).selectOption(workerId)
    await expect(dialog.getByRole("status")).toContainText("Hlavní worker uložen")
    await dialog.getByRole("button", { name: "Nové workflow", exact: true }).click()
    await dialog.getByLabel("ID workflow", { exact: true }).fill("browser-greeting")
    await dialog.getByLabel("Název workflow", { exact: true }).fill("Greeting browser workflow")
    for (const [index, kind, name, input] of [
      [1, "tool", "greet", '{"name":"{{input.name}}"}'],
      [2, "step", "uppercase", '{"text":"{{outputs.step1.text}}"}'],
      [3, "workflow", "suffix", '{"text":"{{outputs.step2.text}}"}']
    ] as const) {
      await dialog.getByRole("button", { name: "Přidat krok", exact: true }).click()
      await dialog.getByLabel(`Export kroku ${index}`, { exact: true }).selectOption(`example/${kind}/${name}`)
      await dialog.getByLabel(`Vstup kroku ${index} JSON`, { exact: true }).fill(input)
    }
    await dialog.getByRole("button", { name: "Přidat spouštěč", exact: true }).click()
    await dialog.getByLabel("ID spouštěče 2", { exact: true }).fill("webhook")
    await dialog.getByRole("checkbox", { name: "Zapnout spouštěč 2", exact: true }).check()
    await dialog.getByLabel("Ověření webhooku 2", { exact: true }).selectOption("none")
    await dialog.getByLabel("Handler webhooku 2", { exact: true }).selectOption("example/message")
    await dialog.getByRole("button", { name: "Přidat spouštěč", exact: true }).click()
    await dialog.getByLabel("ID spouštěče 3", { exact: true }).fill("schedule")
    await dialog.getByLabel("Typ spouštěče 3", { exact: true }).selectOption("cron")
    await dialog.getByLabel("CRON výraz 3", { exact: true }).fill("* * * * *")
    await dialog.getByLabel("Časová zóna 3", { exact: true }).fill("Europe/Prague")
    await dialog.getByLabel("Vstup spouštěče 3 JSON", { exact: true }).fill('{"name":"Schedule"}')
    // Enable CRON only after the manual and webhook assertions to keep this run deterministic.
    await dialog.getByRole("button", { name: "Uložit workflow", exact: true }).click()
    await expect(dialog.getByRole("status")).toContainText("Workflow uloženo")
    await dialog.screenshot({ path: "test-results/workflow-editor.png" })
    await dialog.getByLabel("Vstup ručního běhu JSON", { exact: true }).fill('{"name":"Ada"}')
    await dialog.getByRole("button", { name: "Spustit workflow", exact: true }).click()
    const state = async () => await (await request.get(`/api/workspaces/workflows${query}`)).json() as WorkflowState
    await expect.poll(async () => (await state()).runs.find(run => run.triggerId === "manual")?.status, { timeout: 30_000 }).toBe("success")
    await expect(dialog.locator("details.wf-run").first()).toContainText("Dokončeno")
    const manual = (await state()).runs.find(run => run.triggerId === "manual")!
    expect(manual.workerId).toBe(workerId)
    expect(manual.plugins[0]?.revision).toBe(pinned)
    expect(manual.output).toEqual({ text: "HELLO ADA!" })
    await dialog.getByRole("button", { name: "Canvas", exact: true }).click()
    const canvas = dialog.getByRole("region", { name: "Canvas workflow", exact: true })
    await expect(canvas.getByRole("button", { name: /^Krok \d+:/ })).toHaveCount(3)
    await expect(canvas.getByRole("button", { name: /^Spouštěč \d+:/ })).toHaveCount(3)
    await dialog.getByRole("button", { name: "Zvětšit canvas na celé okno", exact: true }).click()
    const expanded = page.getByRole("dialog", { name: "Canvas workflow – velké zobrazení", exact: true })
    await expect(expanded.getByRole("group", { name: "Výstup workflow", exact: true })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press("Escape")
    await expect(expanded).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await canvas.getByRole("button", { name: "Krok 2: step2", exact: true }).click()
    await expect(dialog.getByRole("complementary", { name: "Detail vybrané položky", exact: true })).toContainText("{{outputs.step1.text}}")
    await dialog.getByRole("button", { name: "Upravit krok", exact: true }).click()
    await expect(dialog.getByLabel("ID kroku 2", { exact: true })).toBeInViewport()
    const duplicate = await request.post(`/api/workspaces/workflows${query}`, { data: { op: "workflow-run", id: "browser-greeting", eventId: manual.eventId, input: { name: "Duplicate" } } })
    expect((await duplicate.json()).id).toBe(manual.id)
    const hook = `/api/webhooks/workflows/${workspace.id}/browser-greeting/webhook`
    const delivery = { headers: { "x-event-id": "browser-delivery" }, data: { name: "Webhook" } }
    const first = await request.post(hook, delivery)
    expect(first.ok(), await first.text()).toBe(true)
    const firstRun = await first.json() as { id: string }
    const repeat = await request.post(hook, delivery)
    expect((await repeat.json()).id).toBe(firstRun.id)
    await expect.poll(async () => (await state()).runs.find(run => run.id === firstRun.id)?.status, { timeout: 30_000 }).toBe("success")
    expect((await state()).runs.find(run => run.id === firstRun.id)?.output).toEqual({ text: "HELLO WEBHOOK!" })
    await dialog.getByRole("checkbox", { name: "Zapnout spouštěč 3", exact: true }).check()
    await dialog.getByRole("button", { name: "Uložit workflow", exact: true }).click()
    await expect(dialog.getByRole("status")).toContainText("Workflow uloženo")
    await expect.poll(async () => (await state()).runs.find(run => run.triggerId === "schedule")?.status, { timeout: 75_000, intervals: [1000] }).toBe("success")
    expect((await state()).runs.find(run => run.triggerId === "schedule")?.output).toEqual({ text: "HELLO SCHEDULE!" })
    // Polling history catches webhook/schedule runs without re-opening the settings page.
    await expect(dialog.locator("details.wf-run")).toHaveCount(3)
    await dialog.getByRole("button", { name: "Canvas", exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(canvas).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await dialog.getByRole("button", { name: "Zvětšit canvas na celé okno" }).click()
    const firstStep = expanded.getByRole("button", { name: "Krok 1: step1" })
    const secondStep = expanded.getByRole("button", { name: "Krok 2: step2" })
    await expect.poll(async () => {
      const firstBox = await firstStep.boundingBox()
      const secondBox = await secondStep.boundingBox()
      return firstBox && secondBox && firstBox.width >= 250 && secondBox.y > firstBox.y + firstBox.height
    }).toBe(true)
    await secondStep.click()
    await expect(expanded.getByRole("button", { name: "Upravit krok" })).toBeInViewport()
    await expanded.getByRole("button", { name: "Přejít na krok step1" }).click()
    await expect(firstStep).toBeInViewport({ ratio: 1 })
    await expect(firstStep).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("Escape")
    await expect(expanded).toHaveCount(0)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await canvas.screenshot({ path: "test-results/workflow-canvas.png" })
    expect(errors).toEqual([])
  } catch (error) {
    throw new Error(`${String(error)}\nWorker output:\n${workerLog}`, { cause: error })
  } finally {
    if (workerId) await action({ op: "delete-worker", workerId }).catch(() => {})
    await stopWorker(worker)
    await action({ op: "delete", id: workspace.id }).catch(() => {})
    await rm(directory, { recursive: true, force: true })
  }
})
