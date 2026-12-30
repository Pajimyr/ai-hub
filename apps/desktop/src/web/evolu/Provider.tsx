import { Component, Suspense, use, useSyncExternalStore, useState, type ReactNode } from "react"
import { getRuntime, EvoluAppProvider, useEvolu, useQuery } from "./app.ts"

import { RelaySync } from "./RelaySync.tsx"
import { UserProfileContext } from "./profile-context.ts"
import { openDesktopAccount } from "./services/identityService.ts"
import { OnboardingRelays, readOnboardingRelays, rememberOnboardingRelays } from "./OnboardingRelays.tsx"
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
    await openDesktopAccount(db.appOwner.mnemonic, profile)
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
const recoveredProfiles = new WeakMap<ReturnType<typeof useEvolu>, Promise<{ profile?: UserProfile; error?: string }>>()
function RecoverProfile({ children, database }: { children: ReactNode; database: ReturnType<typeof useEvolu> }) {
  const [relays, setRelays] = useState<string[]>()
  const [validationError, setValidationError] = useState("")
  if (!recoveredProfiles.has(database)) recoveredProfiles.set(database, (async () => {
    if (location.protocol !== "ai-hub:") return {}
    const profile = await openDesktopAccount(database.appOwner.mnemonic, undefined, relays)
    const result = { profile }
    if (result.profile) await createUserProfileAndWait(database, result.profile)
    rememberOnboardingRelays(relays)
    return result
  })().catch((cause: unknown) => ({ error: cause instanceof Error ? cause.message : "Připojení při obnově účtu selhalo. Zkus to znovu." })))
  const { profile, error } = use(recoveredProfiles.get(database)!)
  if (error) return <div className="identity-page"><div className="identity-card">
    <h1>Obnovení účtu</h1><p role="alert">{validationError || error}</p>
    <form onSubmit={event => {
      event.preventDefault()
      try {
        const urls = readOnboardingRelays(new FormData(event.currentTarget))
        setValidationError(""); recoveredProfiles.delete(database); setRelays(urls)
      } catch (cause) { setValidationError(cause instanceof Error ? cause.message : "Neplatná adresa relaye.") }
    }}>
      <OnboardingRelays urls={relays} />
      <button>Zkusit znovu</button>
    </form>
  </div></div>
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
  const { deps, promise } = getRuntime()
  const error = useSyncExternalStore(deps.evoluError.subscribe, deps.evoluError.get)
  return <>
    {error && <p role="alert">Chyba Evolu: {error.type}. Zkus obnovit stránku.</p>}
    <DatabaseBoundary>
      <Suspense fallback={<p className="loading">Otevírám lokální databázi…</p>}>
        <EvoluAppProvider value={promise} withoutAppOwner={<Onboarding />}>
          <ProfileGate>{children}</ProfileGate>
        </EvoluAppProvider>
      </Suspense>
    </DatabaseBoundary>
  </>
}
