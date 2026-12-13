import { defaultRelayUrls, relayUrls } from "../../../shared/evolu/relays.ts"
import type { useEvolu } from "../app.ts"

type Database = ReturnType<typeof useEvolu>
const listeners = new Set<() => void>()
const snapshots = new Map<string, readonly string[]>()
const pending = new WeakMap<Database, Promise<void>>()
const key = (ownerId: string) => `ai-hub.relays.${ownerId}`
const publish = (ownerId: string, urls: string[]) => {
  localStorage.setItem(key(ownerId), JSON.stringify(urls))
  snapshots.set(ownerId, urls)
  for (const listener of listeners) listener()
}
export const subscribeRelays = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const getRelays = (ownerId: string): readonly string[] => {
  if (!snapshots.has(ownerId)) {
    try { const stored = localStorage.getItem(key(ownerId)); snapshots.set(ownerId, stored === null ? defaultRelayUrls : relayUrls(JSON.parse(stored))) }
    catch { snapshots.set(ownerId, []) }
  }
  return snapshots.get(ownerId)!
}
export function loadRelays(db: Database) {
  if (!pending.has(db)) pending.set(db, (async () => {
    if (location.protocol !== "ai-hub:") return
    const response = await fetch("/api/relays")
    if (!response.ok) throw new Error("Nastavení relayů se nepodařilo načíst.")
    publish(db.appOwner.id, relayUrls(await response.json()))
  })())
  return pending.get(db)!
}
export async function saveRelays(db: Database, input: unknown) {
  let urls = relayUrls(input)
  if (location.protocol === "ai-hub:") {
    const response = await fetch("/api/relays", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls }) })
    const data = await response.json() as unknown
    if (!response.ok) throw new Error((data as { error?: string }).error ?? "Nastavení relayů se nepodařilo uložit.")
    urls = relayUrls(data)
  }
  publish(db.appOwner.id, urls)
}
