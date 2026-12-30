import { useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react"

export type VimMode = "normal" | "insert"

const typingIn = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)

interface Options {
  /** The chat: keys are taken while focus is inside it. */
  readonly root: RefObject<HTMLElement | null>
  /** Its composer field, where insert mode types. */
  readonly input: RefObject<HTMLTextAreaElement | null>
  /** `:name` → what it does. */
  readonly commands: Readonly<Record<string, () => void>>
  /** "m": between the window and full size. */
  readonly toggle: () => void
  /** What "m" does, for the hint. */
  readonly toggleLabel: string
  /** Ctrl+H, or Ctrl+← outside the composer: over to the code editor, when it is open. */
  readonly onLeft?: () => void
}

/**
 * Vim-like modes for a chat. Normal mode scrolls (j/k, gg, G, Ctrl+D/U), runs `:` commands and "m" toggles
 * the size; insert mode (i, a, o or a click into the composer) types, and Esc goes back to normal.
 */
export function useVim({ root, input, commands, toggle, toggleLabel, onLeft }: Options) {
  const [mode, setMode] = useState<VimMode>("normal")
  const [command, setCommand] = useState<string>()
  const [notice, setNotice] = useState("")
  const [pending, setPending] = useState("")
  const line = useRef<HTMLInputElement>(null)

  const timeline = () => root.current?.querySelector<HTMLElement>(".tl")
  const normal = () => {
    setMode("normal")
    setCommand(undefined)
    root.current?.focus({ preventScroll: true })
  }
  const insert = () => {
    setMode("insert")
    setNotice("")
    input.current?.focus()
  }
  const run = (text: string) => {
    setCommand(undefined)
    root.current?.focus({ preventScroll: true })
    const name = text.trim()
    const action = commands[name]
    if (action) action()
    else if (name) setNotice(`Neznámý příkaz :${name} (umím ${Object.keys(commands).map((c) => `:${c}`).join(" ")})`)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey) return
    const handled = () => { event.preventDefault(); event.stopPropagation() }
    // Ctrl+{ and Ctrl+} page the chat a whole screen up or down, in either mode. Matched by the key or,
    // where the layout types braces another way, by the physical bracket keys.
    const page = event.key === "{" || (event.ctrlKey && event.code === "BracketLeft") ? -1 : event.key === "}" || (event.ctrlKey && event.code === "BracketRight") ? 1 : 0
    if (page && (event.ctrlKey || !typingIn(event.target))) {
      const tl = timeline()
      if (tl) { handled(); tl.scrollBy({ top: page * (tl.clientHeight - 40), behavior: "smooth" }) }
      return
    }
    if (event.altKey) return
    if (onLeft && event.ctrlKey && !event.shiftKey && (event.key === "h" || (event.key === "ArrowLeft" && !typingIn(event.target)))) {
      handled()
      onLeft()
      return
    }
    if (typingIn(event.target)) {
      // Esc leaves insert mode (the composer's own menus get it first) and keeps the answer running.
      if (event.key === "Escape" && event.target === input.current) { handled(); normal() }
      return
    }
    const tl = timeline()
    if (event.ctrlKey) {
      if (tl && (event.key === "d" || event.key === "u")) { handled(); tl.scrollBy({ top: (event.key === "d" ? 1 : -1) * tl.clientHeight / 2 }) }
      return
    }
    const key = event.key
    if (pending === "g") {
      setPending("")
      if (key === "g") { handled(); tl?.scrollTo({ top: 0, behavior: "smooth" }); return }
    }
    if (key === "i" || key === "a" || key === "A" || key === "I" || key === "o") { handled(); insert() }
    else if (key === ":") { handled(); setNotice(""); setCommand("") }
    else if (key === "m") { handled(); toggle() }
    else if (key === "j" || key === "ArrowDown") { handled(); tl?.scrollBy({ top: 60 }) }
    else if (key === "k" || key === "ArrowUp") { handled(); tl?.scrollBy({ top: -60 }) }
    else if (key === "G") { handled(); tl?.scrollTo({ top: tl.scrollHeight, behavior: "smooth" }) }
    else if (key === "g") { handled(); setPending("g") }
  }

  // The mode follows focus: in the composer it is insert, anywhere else in the chat normal.
  const onFocusCapture = (event: FocusEvent<HTMLElement>) => {
    const next = event.target === input.current ? "insert" : event.target === line.current ? mode : "normal"
    if (next !== mode) { setMode(next); setNotice("") }
  }

  const modeLine: ReactNode = (
    <div className="vim-line" aria-live="polite">
      {command !== undefined ? (
        <label className="vim-cmd">
          <span aria-hidden="true">:</span>
          <input
            ref={line}
            autoFocus
            aria-label="Příkaz"
            value={command}
            spellCheck={false}
            onChange={(event) => setCommand(event.target.value)}
            onBlur={() => setCommand(undefined)}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); run(command) }
              else if (event.key === "Escape" || (event.key === "Backspace" && command === "")) { event.preventDefault(); event.stopPropagation(); normal() }
            }}
          />
        </label>
      ) : (
        <>
          <span className={`vim-mode ${mode}`}>{mode === "insert" ? "-- INSERT --" : "NORMAL"}</span>
          <span className="vim-notice">{notice || (mode === "normal" ? `i psát · : příkaz · m ${toggleLabel} · j/k gg G · Ctrl+{ }` : "Esc normal")}</span>
          {pending && <span className="vim-pending">{pending}</span>}
        </>
      )}
    </div>
  )

  return { mode, onKeyDown, onFocusCapture, modeLine }
}
