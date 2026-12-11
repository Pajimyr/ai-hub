import { useActionState } from "react"
import { createOwnerSecret, createRandomBytes, Mnemonic, mnemonicToOwnerSecret, NonEmptyTrimmedString100, ownerSecretToMnemonic } from "@evolu/common"
import { useEvoluApp, type useEvolu } from "./app.ts"
import { createUserProfileAndWait, userProfileQuery, type UserProfile } from "./services/userService.ts"
import { rememberSignIn } from "./session.ts"
import { openDesktopAccount } from "./services/identityService.ts"
import { OnboardingRelays, readOnboardingRelays, rememberOnboardingRelays } from "./OnboardingRelays.tsx"
import "./onboarding.css"

type Database = ReturnType<typeof useEvolu>
type State = { error?: string; mnemonic?: Mnemonic; profile?: UserProfile; relays?: string[] }
const profileFrom = (data: FormData): UserProfile => {
  const field = (name: string) => {
    const parsed = NonEmptyTrimmedString100.fromUnknown(String(data.get(name) ?? "").trim())
    if (!parsed.ok) throw new Error("Vyplň jméno, příjmení a nickname, každé nejvýše 100 znaků.")
    return parsed.value
  }
  return { firstName: field("firstName"), lastName: field("lastName"), nickname: field("nickname") }
}
function ProfileFields() {
  return <div className="identity-fields">
    <label>Jméno<input name="firstName" autoComplete="given-name" required maxLength={100} /></label>
    <label>Příjmení<input name="lastName" autoComplete="family-name" required maxLength={100} /></label>
    <label>Nickname<input name="nickname" autoComplete="nickname" required maxLength={100} /></label>
  </div>
}
function Recovery() {
  const app = useEvoluApp()
  const [error, restore, pending] = useActionState(async (_: string, data: FormData) => {
    const parsed = Mnemonic.fromUnknown(String(data.get("mnemonic") ?? "").normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" "))
    if (!parsed.ok) return "Obnovovací fráze není platná. Zkontroluj slova a jejich pořadí."
    try {
      const relays = readOnboardingRelays(data)
      await openDesktopAccount(parsed.value, undefined, relays)
      const result = await app.add(mnemonicToOwnerSecret(parsed.value))
      if (result.ok) rememberOnboardingRelays(relays)
      if (result.ok) rememberSignIn()
      return result.ok ? "" : "Účet se nepodařilo otevřít. Zkus to znovu."
    } catch (cause) { return cause instanceof Error ? cause.message : "Účet se nepodařilo otevřít. Zkus to znovu." }
  }, "")
  return <details className="identity-recovery">
    <summary>Přihlásit se pomocí mnemonic</summary>
    <form action={restore}>
      <label>Obnovovací fráze<textarea name="mnemonic" autoComplete="off" autoCapitalize="none" spellCheck={false} required rows={4} /></label>
      <OnboardingRelays />
      {error && <p role="alert">{error}</p>}
      <button disabled={pending}>{pending ? "Otevírám účet…" : "Obnovit účet"}</button>
      <p className="identity-hint">Fráze obnoví tvou identitu. Data z jiného zařízení vyžadují nastavenou synchronizaci.</p>
    </form>
  </details>
}
export function Onboarding({ database }: { database?: Database }) {
  const app = useEvoluApp()
  const [state, submit, pending] = useActionState<State, FormData>(async (previous, data) => {
    if (previous.mnemonic) {
      if (data.get("backedUp") !== "on") return { ...previous, error: "Potvrď uložení obnovovací fráze." }
      try {
        await openDesktopAccount(previous.mnemonic, previous.profile, previous.relays)
        let db = database
        if (!db) {
          const added = await app.add(mnemonicToOwnerSecret(previous.mnemonic), NonEmptyTrimmedString100.orThrow(previous.profile!.nickname))
          if (!added.ok) return { ...previous, error: "Registraci se nepodařilo uložit. Zkus to znovu." }
          rememberSignIn()
          db = await app.current.get()!.evolu
        }
        rememberSignIn()
        if (location.protocol !== "ai-hub:" && !(await db.loadQuery(userProfileQuery(db))).length) await createUserProfileAndWait(db, previous.profile!)
        rememberOnboardingRelays(previous.relays)
        return previous
      } catch (cause) { return { ...previous, error: cause instanceof Error ? cause.message : "Registraci se nepodařilo uložit. Zkus to znovu." } }
    }
    try {
      const profile = profileFrom(data)
      return { profile, relays: readOnboardingRelays(data), mnemonic: database?.appOwner.mnemonic ?? ownerSecretToMnemonic(createOwnerSecret({ randomBytes: createRandomBytes() })) }
    } catch (cause) { return { error: cause instanceof Error ? cause.message : "Vyplň jméno, příjmení a nickname, každé nejvýše 100 znaků." } }
  }, {})
  return <div className="identity-page">
    <div className="identity-card">
      <h1>{state.mnemonic ? "Ulož si obnovovací frázi" : database ? "Dokončit registraci" : "Vítej v AI Hubu"}</h1>
      <p>{state.mnemonic ? "Tato slova obnoví přístup k účtu. Ulož je bezpečně a nikomu je neposílej." : "Vytvoř si účet, nebo otevři existující pomocí mnemonic."}</p>
      <form action={submit}>
        {state.mnemonic ? <>
          <output aria-label="Obnovovací fráze" className="identity-mnemonic">{state.mnemonic}</output>
          <label className="identity-confirm"><input name="backedUp" type="checkbox" required />Obnovovací frázi mám bezpečně uloženou</label>
        </> : <><ProfileFields /><OnboardingRelays /></>}
        {state.error && <p role="alert">{state.error}</p>}
        <button disabled={pending}>{pending ? "Ukládám…" : state.mnemonic ? "Dokončit registraci" : "Registrovat nový účet"}</button>
      </form>
      {!state.mnemonic && <Recovery />}
    </div>
  </div>
}
