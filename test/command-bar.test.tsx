// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { CommandBar, type Command } from "../src/web/CommandBar.tsx"

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true) })
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren() })

function Harness({ commands, open, full, settle = () => {}, create = () => {} }: { commands: Command[]; open: (id: string) => void; full: (id: string) => void; settle?: (id: string) => void; create?: (text: string, project: string | undefined) => void }) {
  const [query, setQuery] = useState("")
  const [shown, setShown] = useState(true)
  if (!shown) return <p>closed</p>
  const threads = ["UI Změny", "aahahoooj"].filter((title) => title.toLowerCase().includes(query.toLowerCase()))
  return (
    <CommandBar commands={commands} query={query} onQuery={setQuery} onClose={() => setShown(false)} onFull={full} onSettle={settle} projects={[{ id: "p1", name: "ai-hub" }, { id: "p2", name: "web" }]} preferred="p2" onCreate={create}>
      <div className="sidebar">
        {threads.map((title) => <div key={title} className="row" data-thread-id={title} onClick={() => open(title)}>{title}</div>)}
      </div>
    </CommandBar>
  )
}

const type = async (field: HTMLInputElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text)
  field.dispatchEvent(new Event("input", { bubbles: true }))
})
const press = (field: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })) })

it("lists commands and threads, filters both, moves with the keys and runs what is picked", async () => {
  const settings = vi.fn()
  const open = vi.fn()
  const full = vi.fn()
  const commands: Command[] = [
    { id: "new", label: "Nový thread", icon: "edit", keys: "Ctrl+N", run: vi.fn() },
    { id: "settings", label: "Nastavení", icon: "settings", words: "settings", run: settings }
  ]
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Harness commands={commands} open={open} full={full} />))
  const field = host.querySelector<HTMLInputElement>(".cb-field input")!
  // Empty: every thread first, the commands under them.
  expect([...host.querySelectorAll(".cb-cmd span")].map((item) => item.textContent)).toEqual(["Nový thread", "Nastavení"])
  expect(host.querySelectorAll(".cb-threads .row")).toHaveLength(2)
  expect(host.querySelector(".cb-active")?.textContent).toBe("UI Změny")
  // Ctrl+J twice goes past the threads to the first command, Ctrl+K back up twice.
  await press(field, "j", { ctrlKey: true })
  await press(field, "ArrowDown")
  expect(host.querySelector(".cb-active")?.textContent).toContain("Nový thread")
  await press(field, "k", { ctrlKey: true })
  await press(field, "ArrowUp")
  expect(host.querySelector(".cb-active")?.textContent).toBe("UI Změny")
  await press(field, "Enter")
  expect(open).toHaveBeenCalledWith("UI Změny")

  await type(field, "nast")
  expect([...host.querySelectorAll(".cb-cmd span")].map((item) => item.textContent)).toEqual(["Nastavení"])
  expect(host.querySelectorAll(".cb-threads .row")).toHaveLength(0)
  await press(field, "Enter")
  expect(settings).toHaveBeenCalled()
  expect(host.textContent).toBe("closed")
  await act(async () => root.unmount())
})

it("opens a thread full size with Shift+Enter, settles with Ctrl+S and closes on Esc", async () => {
  const full = vi.fn()
  const settle = vi.fn()
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Harness commands={[]} open={vi.fn()} full={full} settle={settle} />))
  const field = host.querySelector<HTMLInputElement>(".cb-field input")!
  await press(field, "ArrowDown")
  await press(field, "s", { ctrlKey: true })
  expect(settle).toHaveBeenCalledWith("aahahoooj")
  expect(host.querySelector(".cb")).not.toBeNull()
  await type(field, "aaha")
  await press(field, "Enter", { shiftKey: true })
  expect(full).toHaveBeenCalledWith("aahahoooj")
  expect(host.textContent).toBe("closed")
  await act(async () => root.unmount())
})

it("offers a new chat when nothing matches and asks which project to start it in", async () => {
  const create = vi.fn()
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Harness commands={[]} open={vi.fn()} full={vi.fn()} create={create} />))
  const field = host.querySelector<HTMLInputElement>(".cb-field input")!
  expect(host.querySelector(".cb-new")).toBeNull()
  await type(field, "oprav login")
  expect(host.querySelector(".cb-new")?.textContent).toContain("Nový chat: „oprav login“")
  await press(field, "Enter")
  // The project step: no project first, the last used one picked.
  expect(host.querySelector(".cb-ask")?.textContent).toContain("„oprav login“")
  expect([...host.querySelectorAll(".cb-places .cb-cmd span")].map((item) => item.textContent)).toEqual(["Bez projektu", "ai-hub", "web"])
  expect(host.querySelector(".cb-active")?.textContent).toBe("web")
  // Esc goes back to the text, Enter again asks again.
  await press(field, "Escape")
  expect(host.querySelector(".cb-ask")).toBeNull()
  expect(field.value).toBe("oprav login")
  await press(field, "Enter")
  await type(field, "ai")
  expect([...host.querySelectorAll(".cb-places .cb-cmd span")].map((item) => item.textContent)).toEqual(["ai-hub"])
  await press(field, "Enter")
  expect(create).toHaveBeenCalledWith("oprav login", "p1")
  expect(host.textContent).toBe("closed")
  await act(async () => root.unmount())
})
