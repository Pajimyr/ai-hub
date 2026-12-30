export function parseRelay(input: string): string {
  try {
    const normalized = input.trim()
    if (/[\s?#]/.test(normalized)) throw new Error()
    const url = new URL(normalized)
    if (url.protocol !== "wss:" || !url.hostname || url.username || url.password || url.search || url.hash) throw new Error()
    return url.href
  } catch { throw new Error("Relay musí být platná wss:// adresa bez parametrů a přihlašovacích údajů.") }
}
