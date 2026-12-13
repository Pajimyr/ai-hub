export const signedOutKey = "ai-hub.identity.signed-out"
export const rememberSignIn = () => localStorage.removeItem(signedOutKey)
export async function signOut() {
  if (location.protocol === "ai-hub:") {
    const response = await fetch("/api/identity/close", { method: "POST" })
    if (!response.ok) throw new Error("Odhlášení se nepodařilo. Zkus to znovu.")
  }
  localStorage.setItem(signedOutKey, "1")
  location.reload()
}
