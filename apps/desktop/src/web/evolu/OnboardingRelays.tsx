import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import { defaultRelayUrls, relayUrls } from "../../shared/evolu/relays.ts"
import { Glyph } from "./OnboardingIcons.tsx"

const key = "ai-hub.onboarding-relays"
export const initialRelays = (): string[] => {
  try { const saved = localStorage.getItem(key); return saved === null ? [...defaultRelayUrls] : relayUrls(JSON.parse(saved)) }
  catch { return [...defaultRelayUrls] }
}
/** Relay URLs chosen in the picker; the picker submits them as one JSON encoded `relays` field. */
export function readOnboardingRelays(data: FormData) {
  let value: unknown
  try { value = JSON.parse(String(data.get("relays") ?? "[]")) } catch { throw new Error("Relay musí být platná ws:// nebo wss:// adresa bez parametrů.") }
  return relayUrls(value)
}
export function rememberOnboardingRelays(urls?: readonly string[]) {
  if (urls) localStorage.setItem(key, JSON.stringify(urls))
}
const hostOf = (url: string) => {
  try { const parsed = new URL(url); return parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname) }
  catch { return url }
}
type Status = "ok" | "fail"
/** Opens a short-lived socket per visible relay so the status dot reflects reachability. */
function useRelayStatus(urls: readonly string[], enabled: boolean) {
  const [status, setStatus] = useState<Record<string, Status>>({})
  const probed = useRef(new Set<string>())
  const sockets = useRef(new Set<WebSocket>())
  const list = urls.join("\n")
  useEffect(() => {
    if (!enabled) return
    for (const url of list.split("\n").filter(Boolean)) {
      if (probed.current.has(url)) continue
      probed.current.add(url)
      let socket: WebSocket
      try { socket = new WebSocket(url) } catch { queueMicrotask(() => setStatus(current => ({ ...current, [url]: "fail" }))); continue }
      sockets.current.add(socket)
      const finish = (result: Status) => {
        clearTimeout(timer)
        if (!sockets.current.delete(socket)) return
        socket.close()
        setStatus(current => ({ ...current, [url]: result }))
      }
      const timer = setTimeout(() => finish("fail"), 5000)
      socket.addEventListener("open", () => finish("ok"))
      socket.addEventListener("error", () => finish("fail"))
    }
  }, [enabled, list])
  useEffect(() => () => { for (const socket of sockets.current) socket.close(); sockets.current.clear() }, [])
  return status
}

export function OnboardingRelays({ urls, onChange }: { urls?: readonly string[]; onChange?: (urls: string[]) => void }) {
  const id = useId()
  const [selected, setSelected] = useState<string[]>(() => [...(urls ?? initialRelays())])
  const [added, setAdded] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState("")
  const [error, setError] = useState("")
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const options = [...new Set([...defaultRelayUrls, ...(urls ?? []), ...selected, ...added])]
  const status = useRelayStatus(options, open)
  const update = (next: string[]) => { setSelected(next); onChange?.(next) }
  const close = useCallback((restoreFocus = false) => {
    setOpen(false); setAdding(false); setDraft(""); setError("")
    if (restoreFocus) toggle.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close() }
    document.addEventListener("pointerdown", outside)
    return () => document.removeEventListener("pointerdown", outside)
  }, [open, close])
  const addCustom = () => {
    try {
      const [url] = relayUrls([draft])
      if (!url) return
      if (!options.includes(url)) setAdded(current => [...current, url])
      if (!selected.includes(url)) update(relayUrls([...selected, url]))
      setAdding(false); setDraft(""); setError("")
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Neplatná adresa relaye.") }
  }
  const choose = (url: string) => {
    try { update(selected.includes(url) ? selected.filter(item => item !== url) : relayUrls([...selected, url])); setError("") }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Neplatná adresa relaye.") }
  }
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(true); return }
    if (!open || (event.key !== "ArrowDown" && event.key !== "ArrowUp") || (event.target as HTMLElement).tagName === "INPUT" && (event.target as HTMLInputElement).type === "text") return
    const items = [...(root.current?.querySelectorAll<HTMLElement>(".id-relay-toggle, .id-relay-menu input, .id-relay-menu button") ?? [])]
    const index = items.indexOf(document.activeElement as HTMLElement)
    const next = items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]
    if (next) { event.preventDefault(); next.focus() }
  }
  return <div className="id-field" role="group" aria-labelledby={`${id}-label`} ref={root} onKeyDown={navigate}>
    <span className="id-label" id={`${id}-label`}>Relaye pro synchronizaci</span>
    <input type="hidden" name="relays" value={JSON.stringify(selected)} />
    <div className="id-relay">
      <div className="id-relay-select" data-open={open || undefined}>
        <div className="id-relay-chips">
          {selected.map(url => <span className="id-chip" key={url}>
            <span>{hostOf(url)}</span>
            <button type="button" className="id-chip-remove" aria-label={`Odebrat relay ${hostOf(url)}`} onClick={() => update(selected.filter(item => item !== url))}><Glyph name="x" size={10} /></button>
          </span>)}
          <button type="button" className="id-relay-toggle" ref={toggle} aria-expanded={open} aria-controls={`${id}-menu`} aria-label="Vybrat relaye" onClick={() => open ? close() : setOpen(true)}>
            {selected.length === 0 && <span className="id-relay-empty">Bez relaye (offline)</span>}
            <Glyph name={open ? "chevron-up" : "chevron-down"} size={14} />
          </button>
        </div>
      </div>
      {open && <div className="id-relay-menu" id={`${id}-menu`} role="group" aria-label="Dostupné relaye">
        {options.map(url => {
          const checked = selected.includes(url)
          return <label className="id-relay-option" data-checked={checked || undefined} key={url}>
            <input type="checkbox" checked={checked} onChange={() => choose(url)} />
            <span className="id-box" aria-hidden="true"><Glyph name="check" size={10} /></span>
            <span className="id-dot" data-status={status[url] ?? "checking"} role="img" aria-label={status[url] === "ok" ? "Relay odpovídá" : status[url] === "fail" ? "Relay neodpovídá" : "Kontroluji relay"} />
            <span className="id-relay-url">{url}</span>
            <span className="id-relay-tag">{defaultRelayUrls.includes(url) ? "výchozí" : "vlastní"}</span>
          </label>
        })}
        <div className="id-menu-divider" />
        {adding
          ? <div className="id-relay-add" data-editing>
            <Glyph name="plus" size={13} />
            <input type="text" inputMode="url" autoFocus value={draft} placeholder="wss://relay.example.com/" aria-label="Adresa vlastního relaye" aria-invalid={error ? true : undefined}
              autoCapitalize="none" autoComplete="off" spellCheck={false}
              onChange={event => { setDraft(event.target.value); setError("") }}
              onKeyDown={event => {
                if (event.key === "Enter") { event.preventDefault(); addCustom() }
                if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setAdding(false); setDraft(""); setError("") }
              }} />
            <button type="button" className="id-relay-add-confirm" onClick={addCustom}>Přidat</button>
          </div>
          : <button type="button" className="id-relay-add" onClick={() => setAdding(true)}><Glyph name="plus" size={13} />Přidat vlastní relay…</button>}
        {error && <p className="id-relay-error" role="alert">{error}</p>}
      </div>}
    </div>
    <p className="id-hint">Vyber jeden nebo více relayů. Při obnově použij stejné jako na původním zařízení. Bez relaye běží aplikace offline.</p>
  </div>
}
