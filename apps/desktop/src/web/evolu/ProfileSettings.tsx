import { useActionState, useContext } from "react"
import { UserProfileContext } from "./profile-context.ts"
import { signOut } from "./session.ts"

export function ProfileSettings() {
  const profile = useContext(UserProfileContext)
  const [error, logout, pending] = useActionState(async () => {
    try { await signOut(); return "" }
    catch (cause) { return cause instanceof Error ? cause.message : "Odhlášení se nepodařilo." }
  }, "")
  if (!profile) return <p>Není otevřený účet.</p>
  return <div className="s-in">
    <div className="s-sec">
      <h3>Profil</h3>
      <dl className="profile-details">
        <dt>Jméno</dt><dd>{profile.firstName}</dd>
        <dt>Příjmení</dt><dd>{profile.lastName}</dd>
        <dt>Nickname</dt><dd>{profile.nickname}</dd>
      </dl>
    </div>
    {location.pathname !== "/mobile/app" && <form className="s-sec" action={logout}>
      <p>Odhlášení zachová tvoje data. Znovu se přihlásíš pomocí mnemonic.</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn" disabled={pending}>{pending ? "Odhlašuji…" : "Odhlásit"}</button>
    </form>}
  </div>
}
