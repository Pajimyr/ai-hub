// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { ThreadBrowser } from "../src/web/ThreadBrowser.tsx"

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren() })
it("keeps the previous browser frame until decoding completes and ignores stale frames", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const source = new EventTarget()
  vi.stubGlobal("EventSource", class { addEventListener = source.addEventListener.bind(source); close() {} })
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  const pending: Array<{ image: object; resolve: () => void }> = []
  vi.stubGlobal("Image", class {
    naturalWidth = 1280
    naturalHeight = 960
    src = ""
    decode() { return new Promise<void>(resolve => pending.push({ image: this, resolve })) }
  })
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const state = { open: true, url: "http://example.test/", title: "Test", loading: false, width: 640, height: 480 }
  const frame = (image: string) => source.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ image, state }) }))
  try {
    await act(async () => root.render(<ThreadBrowser threadId="one" state={state} error="" action={vi.fn()} />))
    await act(async () => frame("first"))
    expect(host.querySelector('img[alt="Živý náhled webové stránky"]')?.getAttribute("src")).toBeUndefined()
    expect(drawImage).not.toHaveBeenCalled()
    await act(async () => pending[0]!.resolve())
    expect(host.querySelector('canvas[aria-label="Živý náhled webové stránky"]')).not.toBeNull()
    expect(drawImage).toHaveBeenCalledTimes(1)
    await act(async () => { frame("slow"); frame("latest") })
    expect(drawImage).toHaveBeenCalledTimes(1)
    await act(async () => pending[2]!.resolve())
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(drawImage).toHaveBeenLastCalledWith(pending[2]!.image, 0, 0)
    await act(async () => pending[1]!.resolve())
    expect(drawImage).toHaveBeenCalledTimes(2)
  } finally { await act(async () => root.unmount()) }
})
