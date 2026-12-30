import type { UserProfile } from "./userService.ts"

export async function openDesktopAccount(mnemonic: string, profile?: UserProfile, relays?: readonly string[]): Promise<UserProfile | undefined> {
  if (location.protocol !== "ai-hub:") return undefined
  const response = await fetch("/api/identity/open", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ mnemonic, profile, relays })
  })
  const result = await response.json() as { profile?: UserProfile; error?: string }
  if (!response.ok) throw new Error(result.error ?? "Účet se nepodařilo otevřít.")
  return result.profile
}
