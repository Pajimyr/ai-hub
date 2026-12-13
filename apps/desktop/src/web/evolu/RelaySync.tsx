import { use, useEffect, useSyncExternalStore, type ReactNode } from "react"
import { ownerRelaySync } from "../../shared/evolu/relays.ts"
import { useEvolu } from "./app.ts"
import { getSettingsShard } from "./services/settingsService.ts"
import { getRelays, loadRelays, subscribeRelays } from "./services/relayService.ts"

export function RelaySync({ children }: { children: ReactNode }) {
  const db = useEvolu()
  use(loadRelays(db))
  const urls = useSyncExternalStore(subscribeRelays, () => getRelays(db.appOwner.id))
  useEffect(() => {
    // Electron synchronizes its authoritative domain database in the main
    // process. This renderer database only holds the local login/profile copy.
    if (location.protocol === "ai-hub:") return
    const sync = ownerRelaySync(db)
    sync.add(db.appOwner)
    sync.add(getSettingsShard(db.appOwner))
    sync.set(urls)
    return () => sync.dispose()
  }, [db, urls])
  return children
}
