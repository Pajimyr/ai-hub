import { Component, Suspense, use, useSyncExternalStore, type ReactNode } from "react"
import { evoluAppPromise, evoluDeps, EvoluAppProvider, useEvolu, useQuery } from "./app.ts"

import { RelaySync } from "./RelaySync.tsx"
import { UserProfileContext } from "./profile-context.ts"
import { Onboarding } from "./Onboarding.tsx"
import { createUserProfileAndWait, userProfileQuery, type UserProfile } from "./services/userService.ts"

class DatabaseBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (this.state.failed) return <div className="loading" role="alert">
      <p>Lokální databázi Evolu se nepodařilo otevřít.</p>
      <button onClick={() => location.reload()}>Zkusit znovu</button>
    </div>
    return this.props.children
  }
}

const desktopSessions = new WeakMap<ReturnType<typeof useEvolu>, Promise<void>>()
function openDesktopIdentity(db: ReturnType<typeof useEvolu>, profile: UserProfile) {
  if (!desktopSessions.has(db)) desktopSessions.set(db, (async () => {
    if (location.protocol !== "ai-hub:") return
    const response = await fetch("/api/identity/open", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mnemonic: db.appOwner.mnemonic, profile })
    })
    if (!response.ok) throw new Error("Lokální účet se nepodařilo otevřít.")
  })())
  return desktopSessions.get(db)!
}
function ProfileGate({ children }: { children: ReactNode }) {
  const db = useEvolu()
  const profiles = useQuery(userProfileQuery(db))
  const profile = profiles[0]
  if (!profile?.firstName || !profile.lastName || !profile.nickname) return <RecoverProfile database={db}>{children}</RecoverProfile>
  return <DesktopIdentity profile={{ firstName: profile.firstName, lastName: profile.lastName, nickname: profile.nickname }}>{children}</DesktopIdentity>
}
const recoveredProfiles = new WeakMap<ReturnType<typeof useEvolu>, Promise<UserProfile | undefined>>()
function RecoverProfile({ children, database }: { children: ReactNode; database: ReturnType<typeof useEvolu> }) {
  if (!recoveredProfiles.has(database)) recoveredProfiles.set(database, (async () => {
    if (location.protocol !== "ai-hub:") return undefined
    const response = await fetch("/api/identity/open", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mnemonic: database.appOwner.mnemonic })
    })
    if (!response.ok) throw new Error("Obnovený účet se nepodařilo otevřít.")
    const result = await response.json() as { profile?: UserProfile }
    if (result.profile) await createUserProfileAndWait(database, result.profile)
    return result.profile
  })())
  const profile = use(recoveredProfiles.get(database)!)
  return profile ? <DesktopIdentity profile={profile}>{children}</DesktopIdentity> : <Onboarding database={database} />
}
function DesktopIdentity({ children, profile }: { children: ReactNode; profile: UserProfile }) {
  const db = useEvolu()
  use(openDesktopIdentity(db, profile))
  return <UserProfileContext value={profile}><RelaySync><Persistence>{children}</Persistence></RelaySync></UserProfileContext>
}

function Persistence({ children }: { children: ReactNode }) {
  const db = useEvolu()
  const persistence = use(db.devicePersistence)
  return <>
    {persistence === "NotPersisted" && <p role="alert">Prohlížeč odmítl trvalé ukládání Evolu. Lokální data se nemusí zachovat.</p>}
    {children}
  </>
}

export function EvoluProvider({ children }: { children: ReactNode }) {
  const error = useSyncExternalStore(evoluDeps.evoluError.subscribe, evoluDeps.evoluError.get)
  return <>
    {error && <p role="alert">Chyba Evolu: {error.type}. Zkus obnovit stránku.</p>}
    <DatabaseBoundary>
      <Suspense fallback={<p className="loading">Otevírám lokální databázi…</p>}>
        <EvoluAppProvider value={evoluAppPromise} withoutAppOwner={<Onboarding />}>
          <ProfileGate>{children}</ProfileGate>
        </EvoluAppProvider>
      </Suspense>
    </DatabaseBoundary>
  </>
}
