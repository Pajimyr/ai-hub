import { useActionState } from "react"
import { switchWorkspace, workspaceAction } from "../workspace-api.ts"

export function WorkspaceInvite() {
  const [state, create, pending] = useActionState(async () => {
    try {
      const { code } = await workspaceAction<{ code: string }>("create-invitation")
      return { code, error: "" }
    } catch (error) { return { code: "", error: error instanceof Error ? error.message : "Pozvánku se nepodařilo vytvořit." } }
  }, { code: "", error: "" })
  return <div className="ws-fields">
    <p>Vytvoř pozvánku a předej ji druhému uživateli. Ve své aplikaci ji přijme přes přepínač workspace → Přijmout pozvánku.</p>
    <p>Pozvánka poskytuje čtení i zápis do tohoto workspace. Osobní identita se nesdílí. Každý, kdo pozvánku získá, může přístup použít.</p>
    <form action={create}><button className="btn pri" disabled={pending}>Vytvořit pozvánku</button></form>
    {state.error && <p role="alert">{state.error}</p>}
    {state.code && <label>Pozvánka do workspace<textarea name="workspace-invitation" readOnly value={state.code} onFocus={event => event.target.select()} /><span>Zkopíruj celý kód a pošli jej pozvanému uživateli.</span></label>}
  </div>
}

export function JoinWorkspace() {
  const [error, accept, pending] = useActionState(async (_previous: string, form: FormData) => {
    try {
      const workspace = await workspaceAction<{ id: string }>("import-invitation", { inviteCode: form.get("inviteCode") })
      switchWorkspace(workspace.id)
      return ""
    } catch (cause) { return cause instanceof Error ? cause.message : "Pozvánku se nepodařilo přijmout." }
  }, "")
  return <details className="workspace-join">
    <summary>Přijmout pozvánku</summary>
    <form action={accept} className="ws-fields">
      <label>Pozvánka do workspace<textarea name="inviteCode" required disabled={pending} /></label>
      <p>Přijetím uložíš přístup do workspace a přidáš relays uvedené v pozvánce.</p>
      <button className="btn pri" disabled={pending}>Přijmout pozvánku</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </details>
}
