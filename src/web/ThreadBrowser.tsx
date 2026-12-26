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
  const requests = useRef(Promise.resolve())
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
      const id = threadId
      const request = requests.current.then(async () => read(await fetch(apiUrl(endpoint(id)), {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input)
      })))
      requests.current = request.then(() => {}, () => {})
      const result = await request
      if (selected.current === threadId && !["evaluate", "snapshot", "screenshot", "pointer", "type", "press", "scroll"].includes(input.action)) setSnapshot({ threadId, state: result.state, error: "" })
      return result
    } catch (cause) {
      if (selected.current === threadId) setSnapshot(current => ({ ...current, threadId, error: cause instanceof Error ? cause.message : String(cause) }))
    }
  }, [threadId])
  return { state, error, action }
}

export function ThreadBrowser({ threadId, state, error, action, switcher, closing = false }: {
  threadId: string
  /** Browser/Files switch when the editor is open too. */
  switcher?: import("react").ReactNode
  state: BrowserState
  error: string
  action: (input: BrowserAction) => Promise<BrowserResponse | undefined>
  /** Playing the close animation before unmounting. */
  closing?: boolean
}) {
  const [address, setAddress] = useState({ source: state.url, value: state.url === "about:blank" ? "" : state.url })
  const url = address.source === state.url ? address.value : state.url === "about:blank" ? "" : state.url
  const [hasFrame, setHasFrame] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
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
    if (hidden) return
    let stream: EventSource | undefined
    let generation = 0
    let painted = 0
    let disposed = false
    const connect = () => {
      stream?.close()
      if (document.visibilityState !== "visible") return
      stream = new EventSource(apiUrl(`${endpoint(threadId)}?stream=1`))
      stream.addEventListener("message", event => {
        const result = JSON.parse(event.data) as BrowserResponse
        if (!result.image) return
        const current = ++generation
        const frame = new Image()
        frame.src = `data:image/png;base64,${result.image}`
        void frame.decode().then(() => {
          if (disposed || current <= painted) return
          const target = canvas.current
          const context = target?.getContext("2d")
          if (!target || !context) return
          if (target.width !== frame.naturalWidth) target.width = frame.naturalWidth
          if (target.height !== frame.naturalHeight) target.height = frame.naturalHeight
          context.drawImage(frame, 0, 0)
          painted = current
          dimensions.current = { width: result.state.width, height: result.state.height }
          setHasFrame(true)
          setFrameError("")
        }).catch(() => {})
      })
      stream.addEventListener("error", () => setFrameError("Obnovuji spojení s browserem…"))
    }
    connect()
    document.addEventListener("visibilitychange", connect)
    return () => { disposed = true; generation++; stream?.close(); document.removeEventListener("visibilitychange", connect) }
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
  const move = useRef<BrowserAction | undefined>(undefined)
  const moving = useRef(false)
  const pointer = (event: React.PointerEvent<HTMLCanvasElement>, phase: "move" | "down" | "up") => {
    const rect = event.currentTarget.getBoundingClientRect()
    const input: BrowserAction = { action: "pointer", phase,
      x: (event.clientX - rect.left) * dimensions.current.width / rect.width,
      y: (event.clientY - rect.top) * dimensions.current.height / rect.height,
      button: event.button === 2 ? "right" : event.button === 1 ? "middle" : "left", count: Math.max(1, event.detail) }
    // Coalesce hover/drag moves instead of building a queue behind the network.
    if (phase !== "move") { move.current = undefined; void action(input); return }
    move.current = input
    if (moving.current) return
    moving.current = true
    void (async () => {
      try { while (move.current) { const next = move.current; move.current = undefined; await action(next) } }
      finally { moving.current = false }
    })()
  }
  const message = error || frameError || state.error
  return (
    <aside className={`thread-browser${hidden ? " browser-hidden" : ""}${closing ? " closing" : ""}`} inert={closing} aria-label="Browser threadu" style={{ width }}>
      {!hidden && <div className="browser-resize" role="separator" aria-label="Šířka browseru" aria-orientation="vertical" tabIndex={0} aria-valuemin={320} aria-valuemax={900} aria-valuenow={width} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return
        event.preventDefault()
        const next = Math.max(320, Math.min(900, width + (event.key === "ArrowRight" ? 20 : -20)))
        setWidth(next); localStorage.setItem("ai-hub.browser-width", String(next))
      }} onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const next = Math.max(320, Math.min(900, event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left))
        setWidth(next); localStorage.setItem("ai-hub.browser-width", String(next))
      }} />}
      <header className="browser-head">
      {!hidden && <><Icon name="browser" size="s" /><span title={state.title}>{state.title || "Browser"}</span>{switcher}</>}
        <button type="button" className="icon-btn" aria-label={hidden ? "Zobrazit browser" : "Sbalit browser"} title={hidden ? "Rozbalit Browser" : "Sbalit Browser"} onClick={() => setHidden(!hidden)}><Icon name="panel" size="s" /></button>
        {!hidden && <button type="button" className="icon-btn" aria-label="Zavřít browser" onClick={() => void run({ action: "close" })}><Icon name="x" size="s" /></button>}
      </header>
        {hidden && <button type="button" className="browser-rail-page icon-btn" aria-label={`Zobrazit stránku: ${state.title || state.url}`} title={`${state.title || "Browser"} · ${state.url}`} onClick={() => setHidden(false)}><Icon name="browser" /></button>}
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
            if (event.nativeEvent.isComposing || ["Control", "Shift", "Alt", "Meta", "Dead", "Process"].includes(event.key)) return
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") return
            event.preventDefault()
            const key = [event.ctrlKey ? "Control" : "", event.metaKey ? "Meta" : "", event.altKey ? "Alt" : "", event.shiftKey ? "Shift" : "", event.key].filter(Boolean).join("+")
            void action({ action: "press", key })
          }} />
          <canvas ref={canvas} aria-label="Živý náhled webové stránky" role="img" style={{ visibility: hasFrame ? "visible" : "hidden" }} tabIndex={0} onContextMenu={event => event.preventDefault()} onPointerDown={event => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            keyboard.current?.focus({ preventScroll: true })
            pointer(event, "down")
          }} onPointerMove={event => pointer(event, "move")} onPointerUp={event => {
            pointer(event, "up")
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          }} onPointerCancel={event => pointer(event, "up")} onPaste={event => {
            event.preventDefault()
            void action({ action: "type", text: event.clipboardData.getData("text/plain") })
          }} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return
            event.preventDefault(); event.stopPropagation()
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
              void action({ action: "type", text: event.key })
              return
            }
            const key = [event.ctrlKey ? "Control" : "", event.metaKey ? "Meta" : "", event.altKey ? "Alt" : "", event.shiftKey && event.key.length > 1 ? "Shift" : "", event.key === " " ? "Space" : event.key].filter(Boolean).join("+")
            void action({ action: "press", key })
          }} />
          {!hasFrame && <div className="browser-empty"><Icon name="browser" /><p>{state.loading ? "Připravuji Chromium. Při prvním otevření se stáhne automaticky." : "Zadej adresu nebo požádej agenta, aby otevřel stránku."}</p></div>}
        </div>
        <footer className="browser-foot">Sdílený s agentem · samostatná session tohoto threadu</footer>
      </>}
    </aside>
  )
}
