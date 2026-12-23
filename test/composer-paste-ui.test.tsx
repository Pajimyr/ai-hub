// @vitest-environment jsdom
import { act, createRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { attachmentRef } from "../src/shared/attachment-refs.ts"
import type { Attachment } from "../src/shared/schema.ts"
import { Composer } from "../src/web/Composer.tsx"

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0))
})
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren() })

function Harness({ onFiles, attachments, initial = "oprav ", onRemove = vi.fn() }: { onFiles: (files: ReadonlyArray<File>) => void; attachments: ReadonlyArray<Attachment>; initial?: string; onRemove?: (id: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <Composer threadId="t" provider="claude" cwd="/p" value={value} issues={[]} attachments={attachments} uploading={0} running={false} hasQueued={false}
      sendKey="enter" chips={null} placeholder="" locked={undefined} issuesEnabled={false} inputRef={createRef()}
      onChange={setValue} onPickIssue={vi.fn()} onFiles={onFiles} onRemoveFile={onRemove} onSend={vi.fn()} onStop={vi.fn()} onError={vi.fn()} />
  )
}

const paste = (target: HTMLTextAreaElement, files: File[]) => {
  const event = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: { files } })
  target.dispatchEvent(event)
}

it("puts a reference to a pasted screenshot at the caret and hides it from the file list", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const onFiles = vi.fn()
  const stored: Attachment = { id: "a1", name: "screenshot-2.png", mime: "image/png", size: 10 }
  await act(async () => root.render(<Harness onFiles={onFiles} attachments={[stored, { id: "a2", name: "log.txt", mime: "text/plain", size: 3 }]} />))
  const box = host.querySelector("textarea")!
  box.setSelectionRange(6, 6)
  await act(async () => paste(box, [new File(["x"], "image.png", { type: "image/png" }), new File(["y"], "notes.txt", { type: "text/plain" })]))
  // screenshot-1 is free; the text file stays a plain attachment.
  expect(box.value).toBe(`oprav ${attachmentRef("screenshot-1.png")} `)
  expect(onFiles.mock.calls[0]![0].map((f: File) => f.name)).toEqual(["screenshot-1.png", "notes.txt"])
  await act(async () => paste(box, [new File(["x"], "image.png", { type: "image/png" })]))
  expect(onFiles.mock.calls[1]![0][0].name).toBe("screenshot-3.png")
  // Files not referenced in the text stay in the list above it.
  expect([...host.querySelectorAll(".attachment-name")].map((n) => n.textContent)).toEqual(["screenshot-2.png", "log.txt"])
  // A referenced one is drawn in the text instead, with its thumbnail behind the reference.
  await act(async () => root.render(<Harness key="again" initial={`viz ${attachmentRef("screenshot-2.png")}`} onFiles={onFiles} attachments={[stored]} />))
  expect(host.querySelectorAll(".attachment-name")).toHaveLength(0)
  expect(host.querySelector<HTMLElement>(".editor-mirror .ref-thumb")?.style.backgroundImage).toContain("/api/threads/t/attachments/a1")
  await act(async () => root.unmount())
})

it("deletes a reference whole, together with its file", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const onRemove = vi.fn()
  const ref = attachmentRef("screenshot-1.png")
  await act(async () => root.render(<Harness initial={`viz ${ref}dál`} onFiles={vi.fn()} onRemove={onRemove} attachments={[{ id: "a1", name: "screenshot-1.png", mime: "image/png", size: 1 }]} />))
  const box = host.querySelector("textarea")!
  const end = 4 + ref.length
  box.setSelectionRange(end, end)
  await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })))
  expect(box.value).toBe("viz dál")
  expect(onRemove).toHaveBeenCalledWith("a1")
  await act(async () => root.unmount())
})
