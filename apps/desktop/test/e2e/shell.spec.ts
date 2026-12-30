import { loginBrowser } from "./fixtures/onboarding.ts"
import { appReady, openSettings, sidebarChip, sidebarPanel } from "./fixtures/shell.ts"
import { expect, test } from "@playwright/test"

let browserErrors: string[] = []

test.beforeEach(async ({ request, page }) => {
  browserErrors = []
  page.on("pageerror", (error) => browserErrors.push(error.message))
  await request.get("/api/login?token=fixture")
  await request.put("/api/settings", { data: { defaultProvider: "claude", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" } })
  await request.patch("/api/threads/thread-1", { data: { title: "Původní konverzace", visited: true, restore: { pinnedAt: null, settledAt: null, snoozedUntil: null } } })
  await loginBrowser(page)
})

test.afterEach(() => { expect(browserErrors).toEqual([]) })

test("shows the dashboard without a composer when no thread is open", async ({ page }) => {
  await page.goto("/")
  await appReady(page)
  await expect(page.locator(".top")).toHaveText("Projekty")
  const dashboard = page.getByRole("region", { name: "Přehled workspace" })
  await expect(dashboard).toBeVisible()
  await expect(dashboard.getByRole("heading", { level: 1 })).toHaveText(/^Dobr/)
  await expect(dashboard.locator(".dash-tile")).toHaveCount(4)
  await expect(dashboard.getByRole("button", { name: /Nové vlákno/ })).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toHaveCount(0)
  // The content column is 1120px wide on a desktop window.
  expect((await dashboard.locator(".dash-content").boundingBox())!.width).toBe(1120)
  // Real data only: the fixture's own project and the local worker, never a sample name.
  await expect(dashboard.getByRole("region", { name: "Běží právě teď" })).toBeVisible()
  await expect(dashboard.getByText("Lokální worker")).toBeVisible()
  await dashboard.locator(".dash-project").first().click()
  await expect(page.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
})

test("has a 28px status bar with real counts and a full-width app", async ({ page }) => {
  await page.goto("/")
  await appReady(page)
  const bar = page.getByRole("contentinfo", { name: "Stavový řádek" })
  await expect(bar).toHaveCSS("height", "28px")
  const box = (await bar.boundingBox())!
  expect(box.x).toBe(0)
  expect(box.width).toBe(page.viewportSize()!.width)
  expect(box.y + box.height).toBe(page.viewportSize()!.height)
  await expect(bar.locator("[data-stat=working]")).toBeVisible()
  await expect(bar.locator("[data-stat=snoozed]")).toBeVisible()
  await expect(bar.locator("[data-stat=done]")).toBeVisible()
  const worker = bar.getByRole("button", { name: /^Vytížení workeru/ })
  await expect(worker.getByText(/· online|· offline/)).toBeVisible()
  await expect(bar.getByText(/^Session |^Context /)).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(bar.getByRole("button", { name: "Nastavení", exact: true })).toBeInViewport({ ratio: 1 })
})

test("slides the sidebar up from the workspace chip on hover and leaves it on mouse out", async ({ page }) => {
  await page.goto("/?view=thread#thread-1")
  await appReady(page)
  const panel = sidebarPanel(page)
  await expect(panel).toHaveAttribute("data-open", "false")
  // Only the workspace chip is the trigger.
  await page.locator("[data-stat=working]").hover()
  await page.waitForTimeout(300)
  await expect(panel).toHaveAttribute("data-open", "false")
  await sidebarChip(page).hover()
  await expect(panel).toHaveAttribute("data-open", "true")
  const viewport = page.viewportSize()!
  // The panel slides in over 140ms: wait for it to settle at 6px from the left and 6px above the status bar.
  // The boosted sidebar is only as high as its content, 720px at most.
  await expect.poll(async () => {
    const box = (await panel.boundingBox())!
    return [box.x, box.width, Math.round(box.y + box.height)]
  }).toEqual([6, 320, viewport.height - 34])
  expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(Math.min(720, viewport.height - 40))
  await expect(panel).toHaveCSS("border-radius", "6px")
  await expect(page.getByRole("searchbox", { name: "Hledat v threadech" })).toBeVisible()
  await expect(panel.locator(".shelf-done .row").getByText("Původní konverzace")).toBeVisible()
  await page.mouse.move(700, 300)
  await expect(panel).toHaveAttribute("data-open", "false", { timeout: 3000 })
})

test("keeps the sidebar open after a click and closes it with Escape", async ({ page }) => {
  await page.goto("/?view=thread#thread-1")
  await appReady(page)
  await sidebarChip(page).click()
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "true")
  await page.mouse.move(700, 300)
  await page.waitForTimeout(500)
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "true")
  await page.keyboard.press("Escape")
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
  await expect(sidebarChip(page)).toBeFocused()
  // Selecting a thread from the panel opens it as a chat window over the page you are on and hides the panel.
  await page.goto("/")
  await sidebarChip(page).click()
  await sidebarPanel(page).locator("[data-thread-id=thread-1]").click()
  const chat = page.locator(".chat-window[data-thread=thread-1]")
  await expect(chat.getByRole("textbox", { name: "Zpráva", exact: true })).toBeVisible()
  await chat.getByRole("button", { name: "Zvětšit chat" }).click()
  await expect(chat).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Zmenšit chat do okna" })).toBeVisible()
  await expect(sidebarPanel(page)).toHaveAttribute("data-open", "false")
})

test("opens settings as a 960x640 modal with breadcrumbs and the workspace switcher", async ({ page }) => {
  await page.goto("/")
  await appReady(page)
  await openSettings(page)
  const dialog = page.getByRole("dialog")
  const box = (await dialog.boundingBox())!
  expect(box.width).toBe(960)
  expect(box.height).toBe(640)
  await expect(dialog.locator(".crumb")).toContainText("Nastavení")
  await dialog.getByRole("button", { name: "Vzhled", exact: true }).click()
  await expect(dialog.locator(".crumb")).toContainText("Vzhled")
  await dialog.getByRole("button", { name: "Přepnout workspace v nastavení" }).click()
  await expect(page.getByRole("menuitemradio", { name: /Lokální workspace/ })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})
