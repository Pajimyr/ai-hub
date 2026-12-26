// @vitest-environment jsdom
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterAll, beforeAll, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import { getCM, Vim } from "@replit/codemirror-vim"
import { Workbench as Backend, workbenchStatus } from "../src/server/workbench/index.ts"
import { Workbench } from "../src/web/workbench/Workbench.tsx"
import { openFile, workbenchOf } from "../src/web/workbench/store.ts"

// jsdom has no layout; CodeMirror measures text ranges.
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

let root = ""
const backend = new Backend()
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "workbench-lsp-ui-")))
  await mkdir(join(root, "src"))
  await writeFile(join(root, "src", "math.ts"), "// helpers\nexport const double = (value: number) => value * 2\n")
  await writeFile(join(root, "src", "main.ts"), 'import { double } from "./math"\nconsole.log(double(21))\n')
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  // The browser talks to the Hub; here the Hub is the backend itself.
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    try {
      return Response.json(await backend.handle("ws", [root], JSON.parse(String(init.body))))
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: workbenchStatus(error) })
    }
  })
})
afterAll(async () => {
  vi.unstubAllGlobals()
  backend.dispose()
  await rm(root, { recursive: true, force: true })
})

const until = async (check: () => boolean, what: string) => {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return
    await act(async () => { await new Promise((done) => setTimeout(done, 100)) })
  }
  throw new Error(`timed out waiting for ${what}`)
}

it("jumps to a definition in another file, which opens in a new tab", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const react = createRoot(host)
  const render = () => react.render(<Workbench threadId="lsp" root={root} hidden={false} />)
  await act(async () => { await openFile("lsp", root, "src/main.ts") })
  await act(async () => render())
  await until(() => host.querySelector(".wb-lsp")?.textContent === "LSP", "language server")
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!
  // Caret on `double` in console.log(double(21)).
  await act(async () => view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 13 } }))
  // "gd" in vim's normal mode, like F12 or Ctrl+click.
  const cm = getCM(view)!
  await act(async () => { Vim.handleKey(cm, "g", "user"); Vim.handleKey(cm, "d", "user") })
  await until(() => workbenchOf("lsp").active === join(root, "src", "math.ts") && view.state.doc.toString().startsWith("// helpers"), "definition tab")
  await act(async () => render())
  expect([...host.querySelectorAll('.wb-tabs [role="tab"]')].map((tab) => tab.textContent)).toEqual(["main.ts", "math.ts"])
  await until(() => view.state.doc.lineAt(view.state.selection.main.head).number === 2, "caret on the definition")
  await act(async () => react.unmount())
}, 90_000)
