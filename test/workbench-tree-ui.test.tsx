// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import { Workbench } from "../src/web/workbench/Workbench.tsx"
import { openFile, showPanel, workbenchOf } from "../src/web/workbench/store.ts"

// jsdom has no layout; CodeMirror measures text ranges.
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

// Lines 2 and 3 change together (one hunk), line 12 is far enough away to be its own hunk.
const lines = Array.from({ length: 14 }, (_, at) => `line ${at + 1}`)
const head = lines.join("\n") + "\n"
const disk = lines.map((text, at) => (at === 1 || at === 2 || at === 11 ? text.toUpperCase() : text)).join("\n") + "\n"

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { op: string; path: string; ref?: string }
    switch (body.op) {
      case "list":
        return Response.json(
          body.path === "/p"
            ? { op: "list", truncated: false, entries: [{ name: "src", path: "/p/src", type: "dir" }, { name: "README.md", path: "/p/README.md", type: "file" }] }
            : { op: "list", truncated: false, entries: [{ name: "a.ts", path: "/p/src/a.ts", type: "file" }] }
        )
      case "git-status":
        return Response.json({ op: "git-status", top: "/p", branch: "main", truncated: false, files: [{ path: "/p/src/a.ts", staged: " ", unstaged: "M" }, { path: "/p/new.ts", staged: "A", unstaged: " " }] })
      case "git-show":
        return Response.json({ op: "git-show", content: body.ref === "index" ? head : null })
      case "read":
        return Response.json({ op: "read", file: { path: body.path, content: disk, version: "v1", size: disk.length, language: "typescript" } })
      default:
        return Response.json({ error: "?" }, { status: 400 })
    }
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)) })

it("browses the project tree, lists git changes and steps through a file's hunks", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  showPanel("tree", true)
  await act(async () => root.render(<Workbench threadId="tree" root="/p" hidden={false} />))
  await settle()

  const rows = () => [...host.querySelectorAll(".wb-tree-list .wb-tree-row")].map((row) => row.textContent)
  expect(rows()).toEqual(["src", "README.md"])
  await act(async () => host.querySelector<HTMLButtonElement>('.wb-tree-row[aria-expanded="false"]')!.click())
  await settle()
  expect(rows()).toEqual(["src", "a.ts", "README.md"])

  // Git mode: unstaged and staged files; opening one turns on hunk mode against the index.
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>(".wb-tree-head button")].find((button) => button.textContent === "Git")!.click())
  await settle()
  expect(host.querySelector(".wb-tree-tools")?.textContent).toContain("main")
  const sections = [...host.querySelectorAll(".wb-git-section")].map((section) => section.textContent)
  expect(sections[0]).toContain("new.ts")
  expect(sections[1]).toContain("a.ts")
  await act(async () => host.querySelector<HTMLButtonElement>('.wb-git-section[aria-label="Změny"] .wb-git-row')!.click())
  await settle()
  await settle()

  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  expect(view.state.doc.toString()).toBe(disk)
  const toolbar = () => host.querySelector(".wb-hunks")?.textContent ?? ""
  expect(toolbar()).toContain("/ 2")
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Další hunk"]')!.click())
  expect(toolbar()).toContain("Hunk 1 / 2")
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2)
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Další hunk"]')!.click())
  expect(toolbar()).toContain("Hunk 2 / 2")
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(12)

  // Turning hunk mode off leaves a plain editor with a button to turn it back on.
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Vypnout hunky"]')!.click())
  expect(host.querySelector(".wb-hunks")).toBeNull()
  expect(host.querySelector(".wb-status-btn")?.textContent).toContain("Hunky")
  await act(async () => root.unmount())
})

it("moves the tree to the git repository of a file opened from elsewhere", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  showPanel("elsewhere", true)
  await act(async () => root.render(<Workbench threadId="elsewhere" root="/thread" hidden={false} />))
  await settle()
  expect(host.querySelector(".wb-tree-root")?.textContent).toContain("thread")
  await act(async () => openFile("elsewhere", "/thread", "/p/src/a.ts"))
  await settle()
  await settle()
  expect(host.querySelector(".wb-tree-root")?.getAttribute("title")).toBe("/p")
  await act(async () => root.unmount())
})

const key = (target: Element, value: string) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })) })

it("gives the panel a vim normal mode without an open file: j/k through the rows, :q closes it", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => showPanel("panel-vim", true))
  await act(async () => root.render(<Workbench threadId="panel-vim" root="/p" hidden={false} />))
  await vi.waitFor(() => expect(host.querySelectorAll(".wb-tree-row").length).toBeGreaterThan(1))
  const aside = host.querySelector<HTMLElement>(".workbench")!
  expect(aside.querySelector(".vim-line .vim-mode")?.textContent).toBe("NORMAL")
  await act(async () => aside.focus())
  await key(aside, "j")
  const rows = [...host.querySelectorAll<HTMLElement>(".wb-tree-row")]
  expect(document.activeElement).toBe(rows[0])
  await key(rows[0]!, "j")
  expect(document.activeElement).toBe(rows[1])
  await key(rows[1]!, "k")
  expect(document.activeElement).toBe(rows[0])
  await key(rows[0]!, ":")
  const line = host.querySelector<HTMLInputElement>(".vim-cmd input")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(line, "q")
    line.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await key(line, "Enter")
  expect(workbenchOf("panel-vim").open).toBe(false)
  await act(async () => root.unmount())
})
