import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject, type SyntheticEvent } from "react"
import type { ToolPart } from "../shared/schema.ts"
import { CodeLines } from "./CodeLines.tsx"
import { highlight } from "./highlight.ts"
import { Icon } from "./Icon.tsx"
import { formatCommand, inputBlocks, isShell, outputBlocks, toneOf, type Block } from "./toolContent.ts"

const tabs = ["Výsledek", "Vstup", "Metadata"] as const
const statuses: Record<ToolPart["status"], string> = { running: "Běží", done: "Dokončeno", error: "Chyba", denied: "Odmítnuto", interrupted: "Přerušeno" }

function Code({ code, language, numbers }: Block) {
  const lines = language ? highlight(code, language) : undefined
  if (lines) return <pre><CodeLines lines={lines} {...(numbers ? { numbers } : {})} /></pre>
  return <pre><code>{code.split("\n").map((line, index, all) => (
    // oxlint-disable-next-line react/no-array-index-key
    <span key={index} className={toneOf(line) && `tone-${toneOf(line)}`}>{line}{index < all.length - 1 && "\n"}</span>
  ))}</code></pre>
}

function Blocks({ blocks, empty }: { readonly blocks: ReadonlyArray<Block>; readonly empty: string }) {
  if (blocks.length === 0) return <p className="inspector-empty">{empty}</p>
  return blocks.map((block, index) => (
    // oxlint-disable-next-line react/no-array-index-key
    <section key={index}>
      {block.label && <h4>{block.label}</h4>}
      {block.code && <Code {...block} />}
    </section>
  ))
}

/** Below this chat width there is no room beside the message, so the detail becomes a modal. */
const SIDE_BY_SIDE = 1000

function useNarrow(frame: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const main = frame.current?.closest("main")
    if (!main) return
    const update = () => setNarrow(main.clientWidth <= SIDE_BY_SIDE)
    update()
    if (!window.ResizeObserver) return
    const observer = new ResizeObserver(update)
    observer.observe(main)
    return () => observer.disconnect()
  }, [frame])
  return narrow
}

export function ToolInspector({ tool, provider, onClose }: { tool: ToolPart; provider?: string; onClose: () => void }) {
  const [tab, setTab] = useState(0)
  const [notice, setNotice] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const frame = useRef<HTMLDialogElement>(null)
  const narrow = useNarrow(frame)
  useEffect(() => {
    if (narrow && frame.current && !frame.current.open) frame.current.showModal()
    heading.current?.focus({ preventScroll: true })
  }, [narrow])
  const Frame = narrow ? "dialog" : "aside"
  return <Frame className="tool-inspector" aria-label="Detail volání" ref={frame} {...(narrow ? {
    onCancel: (event: SyntheticEvent) => { event.preventDefault(); onClose() },
    // A press on the backdrop reaches the dialog itself, outside its own box.
    onClick: (event: MouseEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      if (event.target === event.currentTarget && (event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right)) onClose()
    }
  } : {})} onKeyDown={(event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose() }
  }}>
    <header><span>Detail volání</span><button type="button" className="icon-btn" aria-label="Zavřít detail volání" onClick={onClose}><Icon name="x" /></button></header>
    <div className="inspector-title">
      <h3 ref={heading} tabIndex={-1}>{tool.name}</h3>
      <p className={`inspector-status tool-${tool.status}`}><Icon name={tool.status === "done" ? "check" : tool.status === "running" ? "clock" : "warn"} size="s" />{statuses[tool.status]}</p>
    </div>
    {tool.summary && <div className="inspector-subject">{isShell(tool.name)
      ? <Code code={formatCommand(tool.summary)} language="shellscript" />
      : <p>{tool.summary}</p>}</div>}
    <div role="tablist" aria-label="Obsah detailu volání" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (tab + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
      setTab(next); setNotice("")
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus()
    }}>{tabs.map((label, index) => <button key={label} id={`tool-tab-${index}`} role="tab" type="button" aria-selected={tab === index} aria-controls="tool-panel" tabIndex={tab === index ? 0 : -1} onClick={() => { setTab(index); setNotice("") }}>{label}</button>)}</div>
    <div id="tool-panel" role="tabpanel" aria-labelledby={`tool-tab-${tab}`} tabIndex={0}>
      {tab === 0 && <Blocks blocks={outputBlocks(tool)} empty={tool.status === "running" ? "Čekám na výsledek…" : "Nástroj nevrátil textový výstup."} />}
      {tab === 1 && <Blocks blocks={inputBlocks(tool)} empty="Vstup nebyl zaznamenán." />}
      {tab === 2 && <dl><dt>Nástroj</dt><dd>{tool.name}</dd><dt>Stav</dt><dd>{statuses[tool.status]}</dd><dt>Provider</dt><dd>{provider || "Agent"}</dd><dt>ID volání</dt><dd>{tool.id}</dd></dl>}
    </div>
    {tab < 2 && <button className="inspector-copy" type="button" onClick={() => {
      void (navigator.clipboard ? navigator.clipboard.writeText(tab === 0 ? tool.output ?? "" : tool.detail || tool.summary) : Promise.reject(new Error("Clipboard unavailable"))).then(() => setNotice("Zkopírováno"), () => setNotice("Kopírování se nezdařilo"))
    }}>{tab === 0 ? "Kopírovat výstup" : "Kopírovat vstup"}</button>}
    {notice && <p role="status">{notice}</p>}
  </Frame>
}
