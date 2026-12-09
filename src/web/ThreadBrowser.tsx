import { useCallback, useEffect, useRef, useState } from "react"
import type { BrowserAction, BrowserState } from "../shared/browser.ts"
import { apiUrl } from "./workspace-api.ts"
import { Icon } from "./Icon.tsx"

interface BrowserResponse { state: BrowserState; image?: string; error?: string }
const endpoint = (id: string) => `/api/threads/${encodeURIComponent(id)}/browser`
async function read(response: Response): Promise<BrowserResponse> {
  const data = await response.json() as BrowserResponse
  if (!response.ok) throw new Error(data.error ?? `Browser: ${response.status}`)
  return data
}

/** Poll only metadata while hidden; viewport images are captured only for the visible thread. */
export function useThreadBrowser(threadId: string | undefined) {
  const [snapshot, setSnapshot] = useState<{ threadId?: string; state?: BrowserState; error: string }>({ error: "" })
  const state = snapshot.threadId === threadId ? snapshot.state : undefined
  const error = snapshot.threadId === threadId ? snapshot.error : ""
  const selected = useRef(threadId)
  useEffect(() => {
    selected.current = threadId
    if (!threadId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await read(await fetch(apiUrl(endpoint(threadId)), { signal: controller.signal }))
        if (!controller.signal.aborted) setSnapshot({ threadId, state: result.state, error: "" })
      } catch (cause) { if (!controller.signal.aborted) setSnapshot(current => ({ ...current, threadId, error: cause instanceof Error ? cause.message : String(cause) })) }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 1500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [threadId])
  const action = useCallback(async (input: BrowserAction) => {
    if (!threadId) return
    setSnapshot(current => ({ ...current, error: "" }))
    try {
      const result = await read(await fetch(apiUrl(endpoint(threadId)), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }))
      if (selected.current === threadId && input.action !== "evaluate" && input.action !== "snapshot" && input.action !== "screenshot") setSnapshot({ threadId, state: result.state, error: "" })
      return result
    } catch (cause) {
      if (selected.current === threadId) setSnapshot(current => ({ ...current, threadId, error: cause instanceof Error ? cause.message : String(cause) }))
    }
  }, [threadId])
  return { state, error, action }
}

export function ThreadBrowser({ threadId, state, error, action }: {
  threadId: string
  state: BrowserState
  error: string
  action: (input: BrowserAction) => Promise<BrowserResponse | undefined>
}) {
  const [address, setAddress] = useState({ source: state.url, value: state.url === "about:blank" ? "" : state.url })
  const url = address.source === state.url ? address.value : state.url === "about:blank" ? "" : state.url
  const [image, setImage] = useState<string>()
  const [frameError, setFrameError] = useState("")
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem("ai-hub.browser-width"))
    return saved >= 320 && saved <= 900 ? saved : 480
  })
  const viewport = useRef<HTMLDivElement>(null)
  const keyboard = useRef<HTMLTextAreaElement>(null)
  const dimensions = useRef({ width: state.width, height: state.height })
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        if (document.visibilityState === "visible" && !hidden) {
          const result = await read(await fetch(apiUrl(`${endpoint(threadId)}?frame=1`), { signal: controller.signal }))
          if (!controller.signal.aborted && result.image) {
            dimensions.current = { width: result.state.width, height: result.state.height }
            setImage(`data:image/jpeg;base64,${result.image}`)
            setFrameError("")
          }
        }
      } catch (cause) { if (!controller.signal.aborted) setFrameError(cause instanceof Error ? cause.message : String(cause)) }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [threadId, hidden])
  const run = async (input: BrowserAction) => { setBusy(true); try { await action(input) } finally { setBusy(false) } }
  useEffect(() => {
    const element = viewport.current
    if (!element || hidden) return
    let timer: ReturnType<typeof setTimeout>
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect
      if (!rect || rect.width < 240 || rect.height < 240) return
      clearTimeout(timer)
      timer = setTimeout(() => { void action({ action: "resize", width: rect.width, height: rect.height }) }, 250)
    })
    observer.observe(element)
    return () => { clearTimeout(timer); observer.disconnect() }
  }, [action, hidden])
  const message = error || frameError || state.error
  return (
    <aside className={`thread-browser${hidden ? " browser-hidden" : ""}`} aria-label="Browser threadu" style={{ width }}>
      <div className="browser-resize" role="separator" aria-label="Šířka browseru" aria-orientation="vertical" tabIndex={0} aria-valuemin={320} aria-valuemax={900} aria-valuenow={width} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return
        event.preventDefault()
        const next = Math.max(320, Math.min(900, width + (event.key === "ArrowLeft" ? 20 : -20)))
        setWidth(next); localStorage.setItem("ai-hub.browser-width", String(next))
      }} onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const next = Math.max(320, Math.min(900, innerWidth - event.clientX))
        setWidth(next); localStorage.setItem("ai-hub.browser-width", String(next))
      }} />
      <header className="browser-head">
        <Icon name="browser" size="s" /><span title={state.title}>{state.title || "Browser"}</span>
        <button type="button" className="icon-btn" aria-label={hidden ? "Zobrazit browser" : "Sbalit browser"} onClick={() => setHidden(!hidden)}><Icon name="panel" size="s" /></button>
        <button type="button" className="icon-btn" aria-label="Zavřít browser" onClick={() => void run({ action: "close" })}><Icon name="x" size="s" /></button>
      </header>
      {!hidden && <>
        <form className="browser-navigation" onSubmit={event => { event.preventDefault(); void run({ action: "navigate", url }) }}>
          <button type="button" className="icon-btn" aria-label="Zpět" disabled={busy} onClick={() => void run({ action: "back" })}>‹</button>
          <button type="button" className="icon-btn" aria-label="Vpřed" disabled={busy} onClick={() => void run({ action: "forward" })}>›</button>
          <button type="button" className="icon-btn" aria-label="Obnovit stránku" disabled={busy} onClick={() => void run({ action: "reload" })}><Icon name="refresh" size="s" /></button>
          <input aria-label="Adresa browseru" placeholder="http://localhost:3000" value={url} onChange={event => setAddress({ source: state.url, value: event.target.value })} />
          <button type="submit" className="icon-btn" aria-label="Přejít na adresu" disabled={busy || !url.trim()}><Icon name="up" size="s" /></button>
        </form>
        {message && <p className="browser-error" role="alert">{message}</p>}
        {(busy || state.loading) && <div className="browser-progress" role="status">Načítám browser…</div>}
        <div className="browser-viewport" ref={viewport} onWheel={event => { if (Math.abs(event.deltaY) > 0) void action({ action: "scroll", x: event.deltaX, y: event.deltaY }) }}>
          <textarea ref={keyboard} className="browser-keyboard" aria-label="Psaní do webové stránky" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={event => {
            if (event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing) return
            const text = event.currentTarget.value
            event.currentTarget.value = ""
            if (text) void action({ action: "type", text })
          }} onCompositionEnd={event => {
            const text = event.currentTarget.value
            event.currentTarget.value = ""
            if (text) void action({ action: "type", text })
          }} onPaste={event => {
            event.preventDefault()
            void action({ action: "type", text: event.clipboardData.getData("text/plain") })
          }} onKeyDown={event => {
            event.stopPropagation()
            if (event.nativeEvent.isComposing || ["Control", "Shift", "Alt", "Meta", "Dead", "Process", "Tab"].includes(event.key)) return
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") return
            event.preventDefault()
            const key = [event.ctrlKey ? "Control" : "", event.metaKey ? "Meta" : "", event.altKey ? "Alt" : "", event.shiftKey ? "Shift" : "", event.key].filter(Boolean).join("+")
            void action({ action: "press", key })
          }} />
          {image ? <img src={image} alt="Živý náhled webové stránky" draggable={false} tabIndex={0} onClick={event => {
            keyboard.current?.focus({ preventScroll: true })
            const rect = event.currentTarget.getBoundingClientRect()
            void action({ action: "click", x: (event.clientX - rect.left) * dimensions.current.width / rect.width, y: (event.clientY - rect.top) * dimensions.current.height / rect.height })
          }} onPaste={event => {
            event.preventDefault()
            void action({ action: "type", text: event.clipboardData.getData("text/plain") })
          }} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Tab" && !event.ctrlKey) return
            if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return
            event.preventDefault(); event.stopPropagation()
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
              void action({ action: "type", text: event.key })
              return
            }
            const key = [event.ctrlKey ? "Control" : "", event.metaKey ? "Meta" : "", event.altKey ? "Alt" : "", event.shiftKey && event.key.length > 1 ? "Shift" : "", event.key === " " ? "Space" : event.key].filter(Boolean).join("+")
            void action({ action: "press", key })
          }} /> : <div className="browser-empty"><Icon name="browser" /><p>{state.loading ? "Připravuji Chromium. Při prvním otevření se stáhne automaticky." : "Zadej adresu nebo požádej agenta, aby otevřel stránku."}</p></div>}
        </div>
        <footer className="browser-foot">Sdílený s agentem · samostatná session tohoto threadu</footer>
      </>}
    </aside>
  )
}
