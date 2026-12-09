import { useEffect, useRef, useState } from "react"
import type { ToolPart } from "../shared/schema.ts"
import { Icon } from "./Icon.tsx"

const tabs = ["Výsledek", "Vstup", "Metadata"] as const
const statuses: Record<ToolPart["status"], string> = { running: "Běží", done: "Dokončeno", error: "Chyba", denied: "Odmítnuto", interrupted: "Přerušeno" }

export function ToolInspector({ tool, provider, onClose }: { tool: ToolPart; provider?: string; onClose: () => void }) {
  const [tab, setTab] = useState(0)
  const [notice, setNotice] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  const output = tool.output ?? (tool.status === "running" ? "Čekám na výsledek…" : "Nástroj nevrátil textový výstup.")
  return <aside className="tool-inspector" aria-label="Detail volání" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose() }
  }}>
    <header><span>Detail volání</span><button type="button" className="icon-btn" aria-label="Zavřít detail volání" onClick={onClose}><Icon name="x" /></button></header>
    <h3 ref={heading} tabIndex={-1}>{tool.summary || tool.name}</h3>
    <p className={`inspector-status tool-${tool.status}`}><Icon name={tool.status === "done" ? "check" : tool.status === "running" ? "clock" : "warn"} size="s" />{statuses[tool.status]}</p>
    <div role="tablist" aria-label="Obsah detailu volání" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (tab + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
      setTab(next); setNotice("")
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus()
    }}>{tabs.map((label, index) => <button key={label} id={`tool-tab-${index}`} role="tab" type="button" aria-selected={tab === index} aria-controls="tool-panel" tabIndex={tab === index ? 0 : -1} onClick={() => { setTab(index); setNotice("") }}>{label}</button>)}</div>
    <div id="tool-panel" role="tabpanel" aria-labelledby={`tool-tab-${tab}`} tabIndex={0}>
      {tab === 0 && <pre>{output}</pre>}
      {tab === 1 && <pre>{tool.detail || tool.summary || "Vstup nebyl zaznamenán."}</pre>}
      {tab === 2 && <dl><dt>Nástroj</dt><dd>{tool.name}</dd><dt>Stav</dt><dd>{statuses[tool.status]}</dd><dt>Provider</dt><dd>{provider || "Agent"}</dd><dt>ID volání</dt><dd>{tool.id}</dd></dl>}
    </div>
    {tab < 2 && <button className="inspector-copy" type="button" onClick={() => {
      void (navigator.clipboard ? navigator.clipboard.writeText(tab === 0 ? tool.output ?? "" : tool.detail || tool.summary) : Promise.reject(new Error("Clipboard unavailable"))).then(() => setNotice("Zkopírováno"), () => setNotice("Kopírování se nezdařilo"))
    }}>{tab === 0 ? "Kopírovat výstup" : "Kopírovat vstup"}</button>}
    {notice && <p role="status">{notice}</p>}
  </aside>
}
