import { defaultRelayUrls, relayUrls } from "../../shared/evolu/relays.ts"

const key = "ai-hub.onboarding-relays"
const initialRelays = () => {
  try { const saved = localStorage.getItem(key); return saved === null ? defaultRelayUrls : relayUrls(JSON.parse(saved)) }
  catch { return defaultRelayUrls }
}
export function readOnboardingRelays(data: FormData) {
  return location.protocol === "ai-hub:" ? relayUrls(String(data.get("relays") ?? "").split(/\r?\n/).map(url => url.trim()).filter(Boolean)) : undefined
}
export function rememberOnboardingRelays(urls?: readonly string[]) {
  if (urls) localStorage.setItem(key, JSON.stringify(urls))
}
export function OnboardingRelays({ urls, text }: { urls?: readonly string[]; text?: string }) {
  if (location.protocol !== "ai-hub:") return null
  return <label>Relaye pro synchronizaci
    <textarea name="relays" defaultValue={text ?? (urls ?? initialRelays()).join("\n")} rows={2} autoCapitalize="none" spellCheck={false} placeholder="wss://evolu.phoenixnode.eu/" />
    <span className="identity-hint">Každou ws:// nebo wss:// adresu zadej na samostatný řádek. Při obnově použij stejný relay jako na původním zařízení. Prázdný seznam znamená offline režim.</span>
  </label>
}
