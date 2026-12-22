import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { createOwnerSecret, createRandomBytes, Mnemonic, mnemonicToOwnerSecret, NonEmptyTrimmedString100, ownerSecretToMnemonic } from "@evolu/common"
import { relayUrls } from "../../shared/evolu/relays.ts"
import { useEvoluApp, type useEvolu } from "./app.ts"
import { createUserProfileAndWait, userProfileQuery, type UserProfile } from "./services/userService.ts"
import { saveRelays } from "./services/relayService.ts"
import { rememberSignIn } from "./session.ts"
import { openDesktopAccount } from "./services/identityService.ts"
import { initialRelays, OnboardingRelays, rememberOnboardingRelays } from "./OnboardingRelays.tsx"
import { Glyph } from "./OnboardingIcons.tsx"
import "./onboarding.css"

type Database = ReturnType<typeof useEvolu>
type Step = "register" | "login" | "phrase"
const profileMessage = "Vyplň jméno, příjmení a nickname, každé nejvýše 100 znaků."
const profileFrom = (draft: Record<keyof UserProfile, string>): UserProfile => {
  const field = (name: keyof UserProfile) => {
    const parsed = NonEmptyTrimmedString100.fromUnknown(draft[name].trim())
    if (!parsed.ok) throw new Error(profileMessage)
    return parsed.value
  }
  return { firstName: field("firstName"), lastName: field("lastName"), nickname: field("nickname") }
}
const normalizeMnemonic = (input: string) => input.normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" ")
const generateMnemonic = () => ownerSecretToMnemonic(createOwnerSecret({ randomBytes: createRandomBytes() }))
const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

function Copy({ mnemonic }: { mnemonic: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  useEffect(() => {
    if (state === "idle") return
    const timer = setTimeout(() => setState("idle"), 2000)
    return () => clearTimeout(timer)
  }, [state])
  return <button type="button" className="id-secondary" onClick={() => {
    void (navigator.clipboard?.writeText(mnemonic).then(() => "copied" as const, () => "failed" as const) ?? Promise.resolve("failed" as const)).then(setState)
  }}>
    <Glyph name={state === "copied" ? "check" : "copy"} size={13} />
    {state === "copied" ? "Zkopírováno" : state === "failed" ? "Nelze zkopírovat" : "Zkopírovat"}
  </button>
}
function download(mnemonic: string) {
  const url = URL.createObjectURL(new Blob([`${mnemonic}\n`], { type: "text/plain;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = "ai-hub-obnovovaci-fraze.txt"
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Onboarding({ database }: { database?: Database }) {
  const app = useEvoluApp()
  const id = useId()
  const [step, setStep] = useState<Step>("register")
  const [draft, setDraft] = useState({ firstName: "", lastName: "", nickname: "" })
  const [relays, setRelays] = useState<string[]>(initialRelays)
  const [phrase, setPhrase] = useState("")
  const [generated, setGenerated] = useState<{ mnemonic: Mnemonic; profile: UserProfile; relays: string[] }>()
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const go = (next: Step) => { setError(""); setStep(next); heading.current?.focus({ preventScroll: true }) }
  const field = (name: keyof UserProfile) => ({ value: draft[name], maxLength: 100, required: true, onChange: (event: { target: { value: string } }) => setDraft(current => ({ ...current, [name]: event.target.value })) })

  const register = (event: FormEvent) => {
    event.preventDefault()
    try {
      const profile = profileFrom(draft)
      setGenerated({ profile, relays: relayUrls(relays), mnemonic: database?.appOwner.mnemonic ?? generateMnemonic() })
      setConfirmed(false)
      go("phrase")
    } catch (cause) { setError(message(cause, profileMessage)) }
  }
  const finish = async (event: FormEvent) => {
    event.preventDefault()
    if (!generated) return
    if (!confirmed) return setError("Potvrď uložení obnovovací fráze.")
    setPending(true); setError("")
    try {
      await openDesktopAccount(generated.mnemonic, generated.profile, generated.relays)
      let db = database
      if (!db) {
        const added = await app.add(mnemonicToOwnerSecret(generated.mnemonic), NonEmptyTrimmedString100.orThrow(generated.profile.nickname))
        if (!added.ok) return setError("Registraci se nepodařilo uložit. Zkus to znovu.")
        rememberSignIn()
        db = await app.current.get()!.evolu
      }
      rememberSignIn()
      if (location.protocol !== "ai-hub:") await saveRelays(db, generated.relays)
      if (location.protocol !== "ai-hub:" && !(await db.loadQuery(userProfileQuery(db))).length) await createUserProfileAndWait(db, generated.profile)
      rememberOnboardingRelays(generated.relays)
    } catch (cause) { setError(message(cause, "Registraci se nepodařilo uložit. Zkus to znovu.")) }
    finally { setPending(false) }
  }
  const login = async (event: FormEvent) => {
    event.preventDefault()
    const parsed = Mnemonic.fromUnknown(normalizeMnemonic(phrase))
    if (!parsed.ok) return setError("Obnovovací fráze není platná. Zkontroluj slova a jejich pořadí.")
    setPending(true); setError("")
    try {
      const urls = relayUrls(relays)
      await openDesktopAccount(parsed.value, undefined, urls)
      const result = await app.add(mnemonicToOwnerSecret(parsed.value))
      if (!result.ok) return setError("Účet se nepodařilo otevřít. Zkus to znovu.")
      rememberSignIn()
      if (location.protocol !== "ai-hub:") await saveRelays(await app.current.get()!.evolu, urls)
      rememberOnboardingRelays(urls)
    } catch (cause) { setError(message(cause, "Účet se nepodařilo otevřít. Zkus to znovu.")) }
    finally { setPending(false) }
  }

  const title = step === "phrase" ? "Ulož si obnovovací frázi" : step === "login" ? "Přihlásit se" : database ? "Dokončit registraci" : "Vítej v AI Hubu"
  const subtitle = step === "phrase" ? "Je to jediný způsob, jak se dostat k účtu na jiném zařízení. Nikomu ji neukazuj a nikde ji nesdílej."
    : step === "login" ? "Zadej slova své obnovovací fráze. Obnovíme tvou identitu a data ze synchronizace."
    : database ? "Doplň údaje k účtu a ulož si jeho obnovovací frázi." : "Vytvoř si nový účet, nebo se přihlas pomocí mnemonic fráze."
  const alert = error && <p className="id-error" role="alert">{error}</p>

  return <div className="identity-page">
    <div className="identity-card">
      <header className="id-header">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p>{subtitle}</p>
      </header>
      {step === "register" && <>
        <form className="id-form" onSubmit={register}>
          <div className="id-row">
            <div className="id-field"><label className="id-label" htmlFor={`${id}-first`}>Jméno</label><input id={`${id}-first`} className="id-input" placeholder="Jan" autoComplete="given-name" {...field("firstName")} /></div>
            <div className="id-field"><label className="id-label" htmlFor={`${id}-last`}>Příjmení</label><input id={`${id}-last`} className="id-input" placeholder="Novák" autoComplete="family-name" {...field("lastName")} /></div>
          </div>
          <div className="id-field"><label className="id-label" htmlFor={`${id}-nick`}>Nickname</label><input id={`${id}-nick`} className="id-input" placeholder="jan.novak" autoComplete="nickname" {...field("nickname")} /></div>
          {alert}
          <button className="id-primary">{database ? "Dokončit registraci" : "Registrovat nový účet"}</button>
          <OnboardingRelays urls={relays} onChange={setRelays} />
        </form>
        {!database && <>
          <div className="id-divider" role="separator"><span>nebo</span></div>
          <button type="button" className="id-secondary" onClick={() => go("login")}><Glyph name="key-round" size={13} />Přihlásit se pomocí mnemonic</button>
        </>}
      </>}
      {step === "login" && <>
        <form className="id-form" onSubmit={login}>
          <div className="id-field">
            <label className="id-label" htmlFor={`${id}-phrase`}>Obnovovací fráze</label>
            <textarea id={`${id}-phrase`} className="id-input id-phrase" value={phrase} onChange={event => { setPhrase(event.target.value); setError("") }} aria-describedby={`${id}-phrase-hint`}
              placeholder="slovo1 slovo2 slovo3 …" autoComplete="off" autoCapitalize="none" spellCheck={false} required rows={4} />
            <p className="id-hint" id={`${id}-phrase-hint`}>12 nebo 24 slov oddělených mezerou.</p>
          </div>
          <OnboardingRelays urls={relays} onChange={setRelays} />
          {alert}
          <button className="id-primary" disabled={pending}>{pending ? "Otevírám účet…" : "Obnovit účet"}</button>
        </form>
        <button type="button" className="id-back" onClick={() => go("register")}><Glyph name="arrow-left" size={12} />Zpět na registraci</button>
      </>}
      {step === "phrase" && generated && <form className="id-form id-phrase-form" onSubmit={finish}>
        <ol className="id-words" aria-label="Obnovovací fráze">
          {generated.mnemonic.split(" ").map((word, index) => <li className="id-word" key={index}>
            <span className="id-word-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
            <span>{word}</span>
          </li>)}
        </ol>
        <div className="id-warning"><Glyph name="triangle-alert" size={14} /><p>Bez této fráze nelze účet obnovit. Nemáme ji uloženou.</p></div>
        <div className="id-actions">
          <Copy mnemonic={generated.mnemonic} />
          <button type="button" className="id-secondary" onClick={() => download(generated.mnemonic)}><Glyph name="download" size={13} />Stáhnout</button>
        </div>
        <label className="id-confirm">
          <input type="checkbox" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); setError("") }} />
          <span className="id-check" aria-hidden="true"><Glyph name="check" size={11} /></span>
          Frázi jsem si bezpečně uložil(a)
        </label>
        {alert}
        <button className="id-primary" disabled={pending}>{pending ? "Ukládám…" : "Pokračovat"}</button>
      </form>}
    </div>
  </div>
}
