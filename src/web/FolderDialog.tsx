import { useEffect, useRef, useState } from "react"
import type { FolderListing } from "../shared/schema.ts"
import { api } from "./api.ts"
import { Icon } from "./Icon.tsx"

interface Props {
  readonly remote?: boolean
  readonly title: string
  readonly choose: string
  readonly onChoose: (path: string) => void
  readonly onClose: () => void
}

/** Folder picker. A web page cannot read real paths, so the server lists directories. */
export function FolderDialog({ remote = false, title, choose, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [path, setPath] = useState("")
  const [typed, setTyped] = useState("")
  const [hidden, setHidden] = useState(false)
  const [listing, setListing] = useState<FolderListing>()
  const [error, setError] = useState<string>()
  const [filter, setFilter] = useState("")

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  useEffect(() => {
    let current = true
    if (remote) return
    api.folders(path, hidden).then(
      (next) => {
        if (!current) return
        setListing(next)
        setTyped(next.path)
        setFilter("")
        setError(undefined)
      },
      (cause: unknown) => current && setError(cause instanceof Error ? cause.message : String(cause))
    )
    return () => {
      current = false
    }
  }, [path, hidden, remote])

  const folders = listing?.folders.filter((f) => f.toLowerCase().includes(filter.toLowerCase())) ?? []
  const inside = (name: string) => `${listing?.path.replace(/\/$/, "")}/${name}`

  return (
    <dialog ref={dialog} className="folder-dialog" onClose={onClose} aria-labelledby="folder-title">
      <h2 id="folder-title">{title}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (remote) onChoose(typed)
          else setPath(typed)
        }}
      >
        <input className="tx path" aria-label="Cesta" readOnly={!remote && !listing} value={typed} onChange={(event) => setTyped(event.target.value)} />
        <button type="submit" className="btn">
          Přejít
        </button>
      </form>
      {remote && <p>Zadej absolutní cestu na workeru. Projekt a Git checkout připrav před spuštěním práce na daném zařízení.</p>}
      {error && <p className="error">{error}</p>}
      <input
        type="search"
        className="tx"
        aria-label="Filtrovat složky"
        placeholder="Filtrovat…"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <ul className="folder-list">
        {listing?.parent && (
          <li>
            <button type="button" onClick={() => setPath(listing.parent ?? "")}>
              <Icon name="up" size="s" />
              ..
            </button>
          </li>
        )}
        {folders.map((name) => (
          <li key={name}>
            <button type="button" onClick={() => setPath(inside(name))}>
              <Icon name="folder" size="s" />
              {name}
            </button>
          </li>
        ))}
      </ul>
      <label className="check">
        <input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />
        Skryté složky
      </label>
      <div className="dialog-bar">
        {listing?.isRepo && <span className="pill">git repozitář</span>}
        <button type="button" className="btn" onClick={onClose}>
          Zrušit
        </button>
        <button type="button" className="btn pri" disabled={remote ? !typed.startsWith("/") : !listing} onClick={() => remote ? onChoose(typed) : listing && onChoose(listing.path)}>
          {choose}
        </button>
      </div>
    </dialog>
  )
}
