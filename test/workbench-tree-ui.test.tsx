// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import { Workbench } from "../src/web/workbench/Workbench.tsx"
import { openFile, showPanel } from "../src/web/workbench/store.ts"

// jsdom has no layout; CodeMirror measures text ranges.
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

const disk = "one\nTWO\nthree\nfour\nFIVE\n"
const head = "one\ntwo\nthree\nfour\nfive\n"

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
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(5)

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
