import type { Page } from "playwright-core"

/** Read masked fields on both sides of the snapshot, including frames and open shadow roots. */
async function secrets(page: Page) {
  return Promise.all(page.frames().map(async frame => ({
    url: frame.url(),
    values: await frame.locator("input, textarea, [contenteditable=true]").evaluateAll(elements => elements.flatMap(element => {
      const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      const masked = element instanceof HTMLInputElement && element.type === "password" || !["", "none"].includes(getComputedStyle(element).getPropertyValue("-webkit-text-security"))
      if (!masked) return []
      const values = field ? [element.value, element.defaultValue] : [element.textContent ?? ""]
      return values.flatMap(value => [value, value.replace(/[\u200b\u00ad]/g, "").trim().replace(/\s+/g, " ")]).filter(Boolean)
    }))
  })))
}
export async function browserSnapshot(page: Page) {
  const before = await secrets(page)
  const tree = await page.ariaSnapshot({ mode: "ai", timeout: 8000 })
  const after = await secrets(page)
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Stránka se během čtení změnila. Pořiď nový snapshot.")
  let result = `URL: ${page.url()}\nTitle: ${await page.title()}\n${tree}`
  const values = [...new Set(after.flatMap(frame => frame.values))].toSorted((a, b) => b.length - a.length)
  for (const value of values) {
    if (value.length > 10_000) throw new Error("Maskované pole je příliš dlouhé pro bezpečný snapshot.")
    result = result.split(value).join("[masked]").split(JSON.stringify(value).slice(1, -1)).join("[masked]")
  }
  return result.slice(0, 40_000)
}
