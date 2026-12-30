import { loginBrowser } from "./fixtures/onboarding.ts"
import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await loginBrowser(page)
  await page.goto("/?view=thread#thread-1")
})

/** Agent settings live in the thread menu under the title in the top bar. */
const openAgentSettings = async (page: import("@playwright/test").Page) => {
  await page.locator(".top .crumb .ttl").click()
  await page.getByRole("button", { name: "Správa agenta", exact: true }).click()
}

test("shows provider limitations without calling unsupported discovery", async ({ page }) => {
  await page.route("**/harness*", (route) => route.fulfill({ json: { available: true, capabilities: {} } }))
  await openAgentSettings(page)
  const dialog = page.getByRole("dialog", { name: "Správa agenta" })
  await expect(dialog.getByRole("button", { name: "Zhutnit kontext", exact: true })).toBeDisabled()
  await dialog.getByRole("tab", { name: "Sessions", exact: true }).click()
  await expect(dialog).toContainText("Tuto funkci zvolený provider nepodporuje.")
  await page.keyboard.press("Escape")
  await expect(dialog).not.toBeVisible()
})

test("browses native sessions and history and dispatches fork, resume and structured run", async ({ page }) => {
  const actions: unknown[] = []
  // Native SDK responses are mocked; app rendering and HTTP action wiring are real.
  await page.route("**/api/threads/thread-1/harness*", async (route) => {
    if (route.request().method() === "POST") {
      actions.push(route.request().postDataJSON())
      return route.fulfill({ json: {} })
    }
    const section = new URL(route.request().url()).searchParams.get("section")
    return route.fulfill({ json: {
      available: true, sessionId: "native-session",
      capabilities: { startSession: true, resumeSession: true, forkSession: true, compact: true, runTurn: true, structuredOutput: true, listSessions: true, sessionHistory: true },
      ...(section === "sessions" ? { sessions: [{ id: "native-session", title: "SDK session", updatedAt: 1 }] } : {}),
      ...(section === "history" ? { history: [{ id: "message", role: "user", text: "Historie ze SDK" }] } : {})
    } })
  })
  const open = async () => {
    await openAgentSettings(page)
    return page.getByRole("dialog", { name: "Správa agenta" })
  }
  let dialog = await open()
  await dialog.getByRole("tab", { name: "Sessions", exact: true }).click()
  await expect(dialog).toContainText("SDK session")
  await dialog.getByRole("button", { name: "Historie", exact: true }).click()
  await expect(dialog).toContainText("Historie ze SDK")
  await dialog.getByRole("tab", { name: "Přehled", exact: true }).click()
  await dialog.getByRole("button", { name: "Vytvořit větev", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(actions.pop()).toEqual({ action: "forkSession", sessionId: "native-session" })
  dialog = await open()
  await dialog.getByRole("textbox", { name: "ID session", exact: true }).fill("other-session")
  await dialog.getByRole("button", { name: "Navázat", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(actions.pop()).toEqual({ action: "resumeSession", sessionId: "other-session" })
  dialog = await open()
  await dialog.getByRole("tab", { name: "Jednorázový běh", exact: true }).click()
  await dialog.getByRole("textbox", { name: "Zpráva pro jednorázový běh" }).fill("Return JSON")
  await dialog.getByRole("textbox", { name: "JSON schéma", exact: true }).fill("invalid")
  await dialog.getByRole("button", { name: "Spustit", exact: true }).click()
  await expect(dialog.getByRole("alert")).toContainText("Neplatné JSON schéma")
  await dialog.getByRole("textbox", { name: "JSON schéma", exact: true }).fill('{"type":"object"}')
  await dialog.getByRole("button", { name: "Spustit", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(actions.pop()).toEqual({ action: "runTurn", message: "Return JSON", schema: { type: "object" } })
  dialog = await open()
  await dialog.getByRole("textbox", { name: "Instrukce pro zhutnění" }).fill("Keep decisions")
  await dialog.getByRole("button", { name: "Zhutnit kontext", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(actions.pop()).toEqual({ action: "compact", instructions: "Keep decisions" })
})
