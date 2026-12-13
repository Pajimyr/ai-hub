import { createOwnerWebSocketTransport, RelayUrlFromString, type Owner, type OwnerTransport } from "@evolu/common"

export const defaultRelayUrls: readonly string[] = ["wss://free.evoluhq.com/"]

export function relayUrls(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error("Zadej nejvýše 20 relayů.")
  const urls = value.map(input => {
    const parsed = RelayUrlFromString.fromUnknown(typeof input === "string" ? input.trim() : input)
    if (!parsed.ok) throw new Error("Relay musí být platná ws:// nebo wss:// adresa bez parametrů.")
    return parsed.value
  })
  if (new Set(urls).size !== urls.length) throw new Error("Tento relay už je v seznamu.")
  return urls
}

/** Retain local rows when a transport is removed. An empty list means offline. */
export function ownerRelaySync(database: { useOwner(owner: Owner, options: { transports: readonly [OwnerTransport, ...OwnerTransport[]] }): () => void }) {
  const owners = new Map<string, Owner>()
  let urls: string[] = [], releases: (() => void)[] = []
  const connect = (owner: Owner) => {
    const [first, ...rest] = urls.map(url => createOwnerWebSocketTransport({ url: RelayUrlFromString.orThrow(url), ownerId: owner.id }))
    if (first) releases.push(database.useOwner(owner, { transports: [first, ...rest] }))
  }
  const stop = () => { for (const release of releases) release(); releases = [] }
  return {
    add(owner: Owner) { if (!owners.has(owner.id)) { owners.set(owner.id, owner); connect(owner) } },
    set(value: unknown) { const next = relayUrls(value); stop(); urls = next; for (const owner of owners.values()) connect(owner) },
    dispose: stop
  }
}
