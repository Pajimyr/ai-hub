import { expect, test, type Page } from "@playwright/test"
import { appReady } from "./fixtures/shell.ts"

// A valid BIP-39 phrase used only to exercise sign-in; it never belongs to a real account.
const signInPhrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"

async function open(page: Page) {
  await page.addInitScript(() => {
    // Keep fixture identities offline, as the shared login fixture does.
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith("ai-hub.relays.") && getItem.call(this, key) === null) this.setItem(key, "[]")
      return getItem.call(this, key)
    }
  })
  await page.goto("/api/login?token=fixture")
  await expect(page.getByRole("heading", { name: "Vítej v AI Hubu" })).toBeVisible()
}
const fillProfile = async (page: Page) => {
  await page.getByLabel("Jméno", { exact: true }).fill("Jana")
  await page.getByLabel("Příjmení", { exact: true }).fill("Testová")
  await page.getByLabel("Nickname", { exact: true }).fill("jana.test")
}

test("registers through the generated phrase screen and requires confirmation", async ({ page }) => {
  await open(page)
  await expect(page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" })).toBeVisible()
  await fillProfile(page)
  await page.getByRole("button", { name: "Odebrat relay free.evoluhq.com" }).click()
  await page.getByRole("button", { name: "Registrovat nový účet", exact: true }).click()

  await expect(page.getByRole("heading", { name: "Ulož si obnovovací frázi" })).toBeFocused()
  const words = page.getByRole("list", { name: "Obnovovací fráze" }).getByRole("listitem")
  expect([12, 24]).toContain(await words.count())
  // The phrase is generated per registration, never the design sample.
  expect(await words.allInnerTexts()).not.toContain("orbit\n")
  await expect(page.getByText("Bez této fráze nelze účet obnovit. Nemáme ji uloženou.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Zkopírovat" })).toBeVisible()
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Stáhnout" }).click()
  const saved = await download
  expect(saved.suggestedFilename()).toBe("ai-hub-obnovovaci-fraze.txt")

  const confirm = page.getByRole("checkbox", { name: "Frázi jsem si bezpečně uložil(a)" })
  await expect(confirm).not.toBeChecked()
  await confirm.check()
  await page.getByRole("button", { name: "Pokračovat", exact: true }).click()
  await appReady(page)
})

test("selects, adds and removes relays with the keyboard-accessible picker", async ({ page }) => {
  await open(page)
  const toggle = page.getByRole("button", { name: "Vybrat relaye" })
  await expect(page.getByRole("button", { name: "Odebrat relay free.evoluhq.com" })).toBeVisible()
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  const menu = page.getByRole("group", { name: "Dostupné relaye" })
  await expect(menu.getByRole("checkbox", { name: /wss:\/\/free\.evoluhq\.com\// })).toBeChecked()

  await menu.getByRole("button", { name: "Přidat vlastní relay…" }).click()
  await page.getByLabel("Adresa vlastního relaye").fill("http://nope")
  await page.getByLabel("Adresa vlastního relaye").press("Enter")
  await expect(menu.getByRole("alert")).toContainText("ws:// nebo wss://")
  await page.getByLabel("Adresa vlastního relaye").fill("wss://sync.example.test/")
  await page.getByLabel("Adresa vlastního relaye").press("Enter")
  await expect(menu.getByRole("checkbox", { name: /sync\.example\.test/ })).toBeChecked()
  await expect(page.getByRole("button", { name: "Odebrat relay sync.example.test" })).toBeVisible()

  await menu.getByRole("checkbox", { name: /free\.evoluhq\.com/ }).uncheck()
  await expect(page.getByRole("button", { name: "Odebrat relay free.evoluhq.com" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await page.getByRole("button", { name: "Odebrat relay sync.example.test" }).click()
  await expect(page.getByText("Bez relaye (offline)")).toBeVisible()
})

test("signs in with a recovery phrase, validates it and returns to registration", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" }).click()
  await expect(page.getByRole("heading", { name: "Přihlásit se" })).toBeFocused()
  await page.getByRole("button", { name: "Zpět na registraci" }).click()
  await expect(page.getByRole("heading", { name: "Vítej v AI Hubu" })).toBeVisible()

  await page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" }).click()
  await page.getByRole("button", { name: "Odebrat relay free.evoluhq.com" }).click()
  await page.getByLabel("Obnovovací fráze").fill("not a valid recovery phrase")
  await page.getByRole("button", { name: "Obnovit účet" }).click()
  await expect(page.getByRole("alert")).toContainText("Obnovovací fráze není platná")

  await page.getByLabel("Obnovovací fráze").fill(`  ${signInPhrase.toUpperCase()}\n`)
  await page.getByRole("button", { name: "Obnovit účet" }).click()
  // A restored identity without a profile finishes registration and shows the very same phrase.
  await expect(page.getByRole("heading", { name: "Dokončit registraci" })).toBeVisible()
  await fillProfile(page)
  await page.getByRole("button", { name: "Dokončit registraci", exact: true }).click()
  const words = page.getByRole("list", { name: "Obnovovací fráze" }).getByRole("listitem")
  await expect(words).toHaveCount(12)
  expect((await words.allInnerTexts()).map(text => text.split("\n").pop())).toEqual(signInPhrase.split(" "))
  await page.getByRole("checkbox", { name: "Frázi jsem si bezpečně uložil(a)" }).check()
  await page.getByRole("button", { name: "Pokračovat", exact: true }).click()
  await appReady(page)
})

test("stays reachable and scrollable on a small phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await open(page)
  const card = page.locator(".identity-card")
  expect((await card.boundingBox())!.width).toBeLessThanOrEqual(320)
  await page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" }).scrollIntoViewIfNeeded()
  await expect(page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
