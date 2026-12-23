// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import { CONFLICT } from "../src/shared/workbench.ts"
import { FileLink, FileOpener, FileRoot } from "../src/web/FileLink.tsx"
import { Workbench } from "../src/web/workbench/Workbench.tsx"
import { openFile, parseLocation, workbenchOf } from "../src/web/workbench/store.ts"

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
