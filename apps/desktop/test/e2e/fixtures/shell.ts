import { expect, type Page } from "@playwright/test"

/** The permanent status bar is the first thing of the app shell that is always rendered once signed in. */
export const appReady = (page: Page) => expect(page.getByRole("contentinfo", { name: "Stavový řádek" })).toBeVisible()

/** Workspace chip that slides the floating sidebar up. */
export const sidebarChip = (page: Page) => page.getByRole("button", { name: /^Sidebar vláken:/ })

export const sidebarPanel = (page: Page) => page.locator("#sidebar-panel")

/** Pins the floating sidebar open (hover also opens it; a click makes it stay). */
export async function openSidebar(page: Page) {
  const panel = sidebarPanel(page)
  if ((await panel.getAttribute("data-open")) !== "true" || (await sidebarChip(page).getAttribute("aria-expanded")) !== "true") await sidebarChip(page).click()
  await expect(panel).toHaveAttribute("data-open", "true")
}

export async function openSettings(page: Page) {
  await openSidebar(page)
  await page.getByRole("button", { name: "Nastavení", exact: true }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
}
