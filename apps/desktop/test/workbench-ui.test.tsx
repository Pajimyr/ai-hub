// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import { CONFLICT } from "../src/shared/workbench.ts"
import { FileLink, FileOpener, FileRoot } from "../src/web/FileLink.tsx"
import { Workbench } from "../src/web/workbench/Workbench.tsx"
import { onChatNote, openFile, parseLocation, reloadTab, setHunks, workbenchOf } from "../src/web/workbench/store.ts"

let disk = "const a = 1\nconst b = 2\n"
let version = "v1"
const requests: { op: string; content?: string; version?: string | null }[] = []

// jsdom has no layout; CodeMirror measures text ranges.
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { op: string; path: string; content?: string; version?: string | null }
    requests.push(body)
    if (body.op === "read") return Response.json({ op: "read", file: { path: `/p/${body.path.replace(/^\/p\//, "")}`, content: disk, version, size: disk.length, language: "typescript" } })
    if (body.op === "write") {
      if (body.version !== version) return Response.json({ error: CONFLICT }, { status: 409 })
      disk = body.content!
      version = "v-saved"
      return Response.json({ op: "write", path: body.path, version })
    }
    if (body.op === "git-show") return Response.json({ op: "git-show", content: "one\n" })
    if (body.op === "files") return Response.json({ op: "files", files: ["src/a.ts", "src/deep/b.ts"].filter((path) => path.includes((body as { query?: string }).query ?? "")), truncated: false })
    return Response.json({ error: "?" }, { status: 400 })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren() })

it("reads a line from links like src/a.ts:12:5 and src/a.ts#L3", () => {
  expect(parseLocation("src/a.ts:12:5")).toEqual({ path: "src/a.ts", reveal: { line: 12, column: 5 } })
  expect(parseLocation("src/a.ts#L3")).toEqual({ path: "src/a.ts", reveal: { line: 3, column: 1 } })
  expect(parseLocation("src/a.ts")).toEqual({ path: "src/a.ts" })
})

it("opens a file from the chat in a tab, saves edits and reports a file changed on disk", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = () => root.render(
    <>
      <FileRoot value="/p">
        <FileOpener value={(path) => void openFile("t", "/p", path)}>
          <FileLink path="src/a.ts:2">src/a.ts:2</FileLink>
        </FileOpener>
      </FileRoot>
      {workbenchOf("t").open && <Workbench threadId="t" root="/p" hidden={false} />}
    </>
  )
  await act(async () => render())
  await act(async () => host.querySelector<HTMLButtonElement>(".file-link")!.click())
  await act(async () => render())
  expect([...host.querySelectorAll('.wb-tabs [role="tab"]')].map((tab) => tab.textContent)).toEqual(["a.ts"])
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  expect(view.state.doc.toString()).toBe(disk)
  // The link pointed at line 2.
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2)

  await act(async () => view.dispatch({ changes: { from: 0, insert: "// x\n" } }))
  expect(host.querySelector(".wb-tab-close")?.className).toContain("dirty")
  expect(host.querySelector(".wb-status")?.textContent).toContain("Neuloženo")

  await act(async () => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })) })
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
  expect(requests.at(-1)).toMatchObject({ op: "write", version: "v1", content: "// x\nconst a = 1\nconst b = 2\n" })
  expect(host.querySelector(".wb-tab-close")?.className).not.toContain("dirty")

  // The agent rewrites the file; the next save must not overwrite it.
  version = "agent"
  await act(async () => view.dispatch({ changes: { from: 0, insert: "y" } }))
  await act(async () => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })) })
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
  expect(host.querySelector(".wb-conflict")?.textContent).toContain("Soubor mezitím změnil")
  expect(disk).toBe("// x\nconst a = 1\nconst b = 2\n")
  await act(async () => root.unmount())
})

it("edits like vim: normal-mode motions, insert mode, and :w saves, :q closes the tab", async () => {
  disk = "one\ntwo\nthree\n"
  version = "v1"
  requests.length = 0
  const { getCM, Vim } = await import("@replit/codemirror-vim")
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = () => root.render(workbenchOf("vim").open ? <Workbench threadId="vim" root="/p" hidden={false} /> : <></>)
  await act(async () => { await openFile("vim", "/p", "src/v.ts") })
  await act(async () => render())
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  const cm = getCM(view)!
  await act(async () => view.dispatch({ selection: { anchor: 0 } }))
  // Normal mode: 2G goes to line 2 (j needs a real layout, which jsdom has not), dd deletes it, nothing gets typed.
  await act(async () => { for (const key of ["2", "G", "d", "d"]) Vim.handleKey(cm, key, "user") })
  expect(view.state.doc.toString()).toBe("one\nthree\n")
  // i goes into insert mode, where text is typed (by the browser, here a transaction), and Esc back out.
  const insertMode = () => (cm as unknown as { state: { vim: { insertMode: boolean } } }).state.vim.insertMode
  await act(async () => { Vim.handleKey(cm, "i", "user") })
  expect(insertMode()).toBe(true)
  await act(async () => view.dispatch({ changes: { from: view.state.selection.main.head, insert: "X" } }))
  await act(async () => { Vim.handleKey(cm, "<Esc>", "user") })
  expect(insertMode()).toBe(false)
  expect(view.state.doc.toString()).toBe("one\nXthree\n")
  // handleEx wants an editor already in vim mode, which this one is.
  const ex = (command: string) => Vim.handleEx(cm as Parameters<typeof Vim.handleEx>[0], command)
  await act(async () => { ex("w") })
  await vi.waitFor(() => expect(disk).toBe("one\nXthree\n"))
  await act(async () => { ex("q") })
  await act(async () => render())
  expect(workbenchOf("vim").tabs).toHaveLength(0)
  await act(async () => root.unmount())
})

it("Space+f finds a file, a lone h still moves left after a moment, Ctrl+L goes over to the chat", async () => {
  disk = "abc\n"
  version = "v1"
  const { getCM } = await import("@replit/codemirror-vim")
  const chat = document.createElement("main")
  chat.className = "thread-main"
  chat.tabIndex = -1
  document.body.append(chat)
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = () => root.render(<Workbench threadId="keys" root="/p" hidden={false} />)
  await act(async () => { await openFile("keys", "/p", "src/k.ts") })
  await act(async () => render())
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  expect(getCM(view)).toBeTruthy()
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })) })

  await act(async () => view.dispatch({ selection: { anchor: 2 } }))
  await press("h")
  // Waiting for a possible "hj"; then it is an ordinary h.
  expect(view.state.selection.main.head).toBe(2)
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  expect(view.state.selection.main.head).toBe(1)

  await press(" ")
  await press("f")
  const finder = host.querySelector<HTMLInputElement>(".wb-fuzzy input")!
  expect(finder).not.toBeNull()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(finder, "deep")
    finder.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await vi.waitFor(() => expect([...host.querySelectorAll(".wb-fuzzy li")].map((item) => item.textContent)).toEqual(["b.tssrc/deep"]))
  await act(async () => { finder.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
  await vi.waitFor(() => expect(workbenchOf("keys").tabs.map((tab) => tab.path)).toContain("/p/src/deep/b.ts"))
  expect(host.querySelector(".wb-fuzzy")).toBeNull()

  await press("l", { ctrlKey: true })
  expect(document.activeElement).toBe(chat)
  await act(async () => root.unmount())
})

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const hunks = () => workbenchOf("notes").tabs.find((tab) => tab.path === "/p/src/n.ts")?.hunks

it("Space+h turns hunks on and off, Space+c comments on the selected lines and hands it to the chat", async () => {
  disk = "one\ntwo\nthree\nfour\n"
  version = "v1"
  const notes: { threadId: string; target: { path: string; from: number; to: number; code: string }; note: string; send: boolean }[] = []
  const stop = onChatNote((note) => notes.push(note))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { await openFile("notes", "/p", "src/n.ts") })
  await act(async () => root.render(<Workbench threadId="notes" root="/p" hidden={false} />))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  const press = (key: string) =>
    act(async () => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) })

  const { getChunks } = await import("@codemirror/merge")
  for (let round = 0; round < 3; round++) {
    await press(" ")
    await press("h")
    await settle()
    expect(hunks()).toBe("HEAD")
    expect(getChunks(view.state)?.chunks.length).toBeGreaterThan(0)
    expect(host.querySelector(".wb-hunks")).not.toBeNull()
    await press(" ")
    await press("h")
    await settle()
    expect(hunks()).toBeUndefined()
    expect(getChunks(view.state)).toBeNull()
    expect(host.querySelector(".wb-hunks")).toBeNull()
  }

  // Lines 2–3 selected.
  await act(async () => view.dispatch({ selection: { anchor: 4, head: 11 } }))
  await press(" ")
  await press("c")
  const box = host.querySelector<HTMLTextAreaElement>(".wb-comment textarea")!
  expect(host.querySelector(".wb-comment-head code")?.textContent).toBe("n.ts:2–3")
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "rename these")
    box.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
  expect(notes).toEqual([{ threadId: "notes", target: { path: "/p/src/n.ts", from: 2, to: 3, code: "two\nthree", language: "typescript" }, note: "rename these", send: false }])
  const { commentFile, commentName } = await import("../src/web/workbench/CodeComment.tsx")
  expect(commentName(notes[0]!.target as never, new Set())).toBe("n.ts-L2-3")
  expect(commentName(notes[0]!.target as never, new Set(["n.ts-L2-3"]))).toBe("n.ts-L2-3-2")
  // The server keeps the name as it is, so the chip and the uploaded snippet match.
  const { safeName } = await import("../src/server/attachments.ts")
  expect(safeName("n.ts-L2-3-2")).toBe("n.ts-L2-3-2")
  expect(safeName(commentName({ path: "/p/my file (1).ts", from: 4, to: 4, code: "", language: undefined }, new Set()))).toBe("my_file__1_.ts-L4")
  expect(commentFile(notes[0]!.target as never)).toBe("/p/src/n.ts:2-3\n\n```typescript\ntwo\nthree\n```\n")

  // Ctrl+Enter: the same, marked to be sent right away.
  await press(" ")
  await press("c")
  const again = host.querySelector<HTMLTextAreaElement>(".wb-comment textarea")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(again, "ship it")
    again.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })) })
  expect(notes.at(-1)).toMatchObject({ note: "ship it", send: true })
  expect(host.querySelector(".wb-noted")?.textContent).toBe("Komentář odeslán")
  expect(host.querySelector(".wb-comment")).toBeNull()
  stop()
  await act(async () => root.unmount())
})

it("a reload from disk that was already loading does not switch hunk mode back on", async () => {
  disk = "x\n"
  version = "v1"
  await openFile("race", "/p", "src/r.ts")
  setHunks("race", "/p/src/r.ts", "HEAD")
  disk = "y\n"
  version = "v2"
  const loading = reloadTab("race", "/p", "/p/src/r.ts")
  // Switched off while the file is still on its way.
  setHunks("race", "/p/src/r.ts", undefined)
  await loading
  const tab = workbenchOf("race").tabs.find((item) => item.path === "/p/src/r.ts")!
  expect(tab.saved).toBe("y\n")
  expect(tab.hunks).toBeUndefined()
})
