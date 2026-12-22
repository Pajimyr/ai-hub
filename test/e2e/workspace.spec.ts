import { loginBrowser } from "./fixtures/onboarding.ts"
import { appReady, openSettings, openSidebar, sidebarChip, sidebarPanel } from "./fixtures/shell.ts"
import { expect, test } from "@playwright/test"
import type { APIRequestContext, Page } from "@playwright/test"
import type { ServerEvent, Thread } from "../../src/shared/schema.ts"

let browserErrors: string[] = []

const settings = { defaultProvider: "claude", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" }

const readSnapshot = async () => {
  const response = await fetch("http://127.0.0.1:5180/api/events", { headers: { cookie: "aihub_token=fixture" } })
  const reader = response.body!.getReader()
  let text = ""
  while (!text.includes("\n\n")) text += new TextDecoder().decode((await reader.read()).value)
  await reader.cancel()
  return JSON.parse(text.slice(6).split("\n\n")[0]!) as Extract<ServerEvent, { type: "snapshot" }>
}

const newThread = async (request: APIRequestContext, page: Page) => {
  const response = await request.post("/api/threads", { data: { projectId: "project-1", provider: "claude", model: "demo-fast" } })
  const thread = await response.json() as Thread
  await page.goto(`/?view=thread#${thread.id}`)
  return thread
}

test.beforeEach(async ({ request, page }) => {
  browserErrors = []
  page.on("pageerror", (error) => browserErrors.push(error.message))
  await request.get("/api/login?token=fixture")
  await loginBrowser(page)
  await appReady(page)
  const snapshot = await readSnapshot()
  for (const thread of snapshot.threads) if (thread.id !== "thread-1") {
    expect((await request.delete(`/api/threads/${thread.id}`, { headers: { "content-type": "application/json" } })).ok()).toBe(true)
  }
  await request.patch("/api/threads/thread-1", { data: { title: "Původní konverzace", visited: true, restore: { pinnedAt: null, settledAt: null, snoozedUntil: null } } })
  await request.put("/api/settings", { data: settings })
})

test.afterEach(() => { expect(browserErrors).toEqual([]) })

test("keeps the existing thread hash and markdown with a full-width app and a floating sidebar", async ({ page }) => {
  await page.goto("/?view=thread#thread-1")
  await expect(page.getByText("Původní vzhled", { exact: true })).toBeVisible()
  await expect(page.locator(".markdown pre")).toHaveText("const ready = true")
  // There is no permanent sidebar: the app spans the whole window and the panel starts hidden.
  await expect(page.locator("main.thread-main")).toHaveCSS("width", `${page.viewportSize()!.width}px`)
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
  await page.keyboard.press("Control+b")
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "true")
  const box = (await sidebarPanel(page).boundingBox())!
  expect(box.x).toBe(6)
  expect(box.width).toBe(320)
  await page.keyboard.press("Control+b")
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
  await page.reload()
  await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
})

test("creates a thread by keyboard, completes slash commands and receives an SSE reply", async ({ page }) => {
  await page.keyboard.press("Control+n")
  await expect(page.getByRole("heading", { name: "Na čem budeme pracovat?" })).toBeVisible()
  const composer = page.getByRole("textbox", { name: "Zpráva", exact: true })
  await composer.fill("Ahoj /to")
  await expect(page.getByRole("listbox", { name: "Příkazy" })).toBeVisible()
  await expect(page.getByRole("option", { name: /^\/tool\b/ })).toBeVisible()
  await composer.press("Tab")
  await expect(composer).toHaveValue("Ahoj /tool ")
  await composer.press("Escape")
  await composer.press("Enter")
  await page.getByRole("button", { name: "Povolit", exact: true }).click()
  await expect(page.locator(".markdown").last()).toContainText("demo odpověď")
})

test("keeps issue mentions, file uploads, text previews and sending", async ({ page, request }) => {
  await newThread(request, page)
  // GitHub is external to this app; keep issue suggestions deterministic.
  await page.route("**/api/issues?*", (route) => route.fulfill({ json: { issues: [{ number: 42, title: "Migrace na Next.js", url: "https://example.com/issues/42", state: "OPEN" }] } }))
  const composer = page.getByRole("textbox", { name: "Zpráva", exact: true })
  await composer.fill("Vyřeš #42")
  await expect(page.getByRole("listbox", { name: "Issues" })).toBeVisible()
  await expect(page.getByRole("option", { name: /^#42\b/ })).toBeVisible()
  await composer.press("Tab")
  await page.locator('input[type="file"]').setInputFiles({ name: "poznamka.txt", mimeType: "text/plain", buffer: Buffer.from("Obsah přílohy") })
  await expect(page.locator(".attachments")).toContainText("poznamka.txt")
  await page.locator(".attachments .thumb").click()
  await expect(page.getByRole("dialog")).toContainText("Obsah přílohy")
  await page.keyboard.press("Escape")
  const sending = page.waitForRequest((entry) => new URL(entry.url()).pathname.endsWith("/messages") && entry.method() === "POST")
  await page.getByRole("button", { name: "Odeslat", exact: true }).click()
  await expect(page.locator(".markdown").last()).toContainText("demo odpověď")
  const sent = (await sending).postDataJSON()
  expect(sent.attachments).toHaveLength(1)
  expect(sent.issues[0].number).toBe(42)
})

test("keeps theme persistence and configures providers only on workers", async ({ page }) => {
  await openSettings(page)
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Vzhled", exact: true }).click()
  await dialog.getByRole("button", { name: /Světlý/ }).click()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light")
  await page.keyboard.press("Escape")
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light")
  await openSettings(page)
  await expect(page.getByRole("dialog").getByText("Výchozí AI pro nový thread")).toHaveCount(0)
  await page.getByRole("dialog").getByRole("button", { name: "Workery", exact: true }).click()
  await page.getByRole("dialog").getByRole("button", { name: /Lokální worker.*lokální/ }).click()
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Provideři workeru" })).toBeVisible()
  await expect(page.getByRole("dialog").getByRole("checkbox", { name: "Demo (bez AI)" })).toBeChecked()
})

test("keeps search, settling and undo", async ({ page }) => {
  await page.keyboard.press("Control+k")
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "true")
  const search = page.getByRole("searchbox", { name: "Hledat v threadech" })
  await expect(search).toBeFocused()
  await search.fill("puvodni")
  await expect(page.locator(".row")).toHaveCount(1)
  await search.fill("")
  await page.goto("/?view=thread#thread-1")
  await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
  await page.keyboard.press("Control+Shift+s")
  await expect(page.getByRole("button", { name: "Zpět", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Zpět", exact: true }).click()
  await openSidebar(page)
  await expect(page.locator(".shelf-settled .row").getByText("Původní konverzace")).toHaveCount(0)
  await page.getByRole("searchbox", { name: "Hledat v threadech" }).fill("puvodni")
  await expect(page.locator(".shelf-results .row").getByText("Původní konverzace")).toBeVisible()
})

test("keeps the narrow layout and sidebar controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/?view=thread#thread-1")
  await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
  await sidebarChip(page).click()
  await expect(page.getByRole("button", { name: "Nastavení", exact: true })).toBeVisible()
  const box = (await sidebarPanel(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await page.keyboard.press("Escape")
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("serves the unchanged ghost animation and PDF worker locally", async ({ page }) => {
  const calm = await page.request.get("/generated/duch.svg")
  const thinking = await page.request.get("/generated/duch-thinking.svg")
  expect(calm.ok()).toBe(true)
  expect(await thinking.text()).toBe((await calm.text()).replaceAll('dur="11s"', 'dur="5.5s"'))
  const worker = await page.request.get("/generated/pdf.worker.min.mjs")
  expect(worker.ok()).toBe(true)
  expect(worker.headers()["content-type"]).toMatch(/javascript/)
})

test("renders PDF thumbnails and full previews using the real PDF worker", async ({ page, request }) => {
  await newThread(request, page)
  // A small valid PDF; calculate xref offsets so this exercises parsing and rendering.
  const drawing = "0 0 100 100 re S\n"
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(drawing)} >>\nstream\n${drawing}endstream`
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  await page.locator('input[type="file"]').setInputFiles({ name: "nahled.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) })
  await expect(page.locator(".thumb .pdf-pages canvas")).toBeVisible()
  await page.getByRole("button", { name: "Náhled nahled.pdf", exact: true }).click()
  await expect(page.getByRole("dialog").locator(".pdf-pages canvas")).toBeVisible()
})

test("retains the missing-token message", async ({ page, context }) => {
  await context.clearCookies()
  await page.reload()
  await expect(page.getByText("Chybí přístup.", { exact: false })).toBeVisible()
})

test("assigns an existing worker to a new workspace from settings and executes there", async ({ page, request }) => {
  const view = await (await request.get("/api/workspaces")).json()
  const worker = view.workers.find((item: { local?: boolean }) => item.local)
  const created = await (await request.post("/api/workspaces", { data: { name: "Assigned workspace", kind: "local" } })).json()
  try {
    await page.goto(`/?workspace=${created.id}`)
    await openSettings(page)
    await page.getByRole("dialog").getByRole("button", { name: "Přiřazení workerů", exact: true }).click()
    await expect(page.getByRole("dialog").getByText("Workspace nemá přiřazený worker.", { exact: false })).toBeVisible()
    await page.getByRole("button", { name: "Přiřadit", exact: true }).click()
    await expect(page.getByText("Worker přiřazen", { exact: true })).toBeVisible()
    const next = await (await request.get("/api/workspaces")).json()
    expect(next.workers.find((item: { id: string }) => item.id === worker.id).approved).toContain(created.id)
    await page.keyboard.press("Escape")
    await page.keyboard.press("Control+n")
    const composer = page.getByRole("textbox", { name: "Zpráva", exact: true })
    await composer.fill("Run on shared worker")
    await composer.press("Enter")
    await expect(page.locator(".markdown").last()).toContainText("demo odpověď")
    const finished = await (await request.get("/api/workspaces")).json()
    expect(finished.runs.find((run: { workspaceId: string }) => run.workspaceId === created.id).workerId).toBe(worker.id)
  } finally {
    await request.post(`/api/workspaces/action?workspace=${created.id}`, { data: { op: "delete" } })
    const remaining = await (await request.get("/api/workspaces")).json()
    const shared = remaining.workers.find((item: { id: string }) => item.id === worker.id)
    expect(shared.approved).not.toContain(created.id)
    expect(shared.approved).toContain("local")
  }
})

for (const theme of ["dark", "light"] as const) {
  for (const scene of ["desktop", "mobile", "settings", "model"] as const) {
    test(`preserves the current ${scene} appearance in ${theme} mode`, async ({ page }) => {
      if (scene === "mobile") await page.setViewportSize({ width: 390, height: 844 })
      await page.request.put("/api/settings", {
        data: { ...settings, theme }
      })
      const seed = (await readSnapshot()).threads.find(thread => thread.id === "thread-1")!
      await page.clock.setFixedTime(seed.updatedAt + 1000)
      await page.goto("/?view=thread#thread-1")
      await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
      if (scene === "settings") await openSettings(page)
      if (scene === "model") await page.getByRole("button", { name: /^Model:/ }).click()
      // SMIL animation has a different frame on every capture; keep testing its
      // asset separately and compare the rest against the reviewed UI.
      await expect(page).toHaveScreenshot(`${scene}-${theme}.png`, { mask: [page.locator(".duch"), page.locator(".mm .col:first-child"), page.locator(".turn-label time"), page.locator(".msg-meta > span:first-child")] })
    })
  }
}
