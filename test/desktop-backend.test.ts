import { createRequire } from "node:module"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { expect, it } from "vitest"

const require = createRequire(import.meta.url)

it("keeps the main event loop responsive while the desktop backend blocks, streams and cancels", async () => {
  const root = await mkdtemp(join(tmpdir(), "ai-hub-backend-"))
  let application: { handle(request: Request): Promise<Response>; dispose(): Promise<void> } | undefined
  try {
    await mkdir(join(root, "dist/web"), { recursive: true })
    await writeFile(join(root, "package.json"), '{"type":"module"}')
    await writeFile(join(root, "dist/web/desktop-application.js"), `
      export async function createDesktopApplication() {
        return {
          async handle(request) {
            if (new URL(request.url).pathname === '/error') throw new Error('backend failure');
            if (new URL(request.url).pathname === '/exit') process.exit(7);
            if (new URL(request.url).pathname === '/empty') return new Response(null, {status: 204});
            if (new URL(request.url).pathname === '/block') {
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
              return new Response(await request.arrayBuffer(), {status: 201, headers: {'x-backend': 'worker'}});
            }
            let cancelled = false;
            return new Response(new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('first'));
                request.signal.addEventListener('abort', () => { if (!cancelled) controller.close() }, {once:true});
              },
              cancel() { cancelled = true }
            }), {headers: {'content-type': 'text/event-stream'}});
          },
          async dispose() {}
        };
      }
    `)
    // Load through the same boundary used by Electron's protocol handler.
    const { openDesktopBackend } = require("../electron/backend.cjs")
    application = await openDesktopBackend(root, join(root, "data"))
    let responseReady = false
    const pending = application!.handle(new Request("https://app/block", { method: "POST", body: new Uint8Array([0, 255, 42]) }))
      .then(response => { responseReady = true; return response })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(responseReady, "A blocked backend must not delay the main event loop's timer").toBe(false)
    const response = await pending
    expect(response.status).toBe(201)
    expect(response.headers.get("x-backend")).toBe("worker")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 255, 42]))
    const abort = new AbortController()
    const stream = await application!.handle(new Request("https://app/stream", { signal: abort.signal }))
    const reader = stream.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("first")
    abort.abort()
    await expect(reader.read()).rejects.toThrow()
    expect((await application!.handle(new Request("https://app/empty"))).status).toBe(204)
    await expect(application!.handle(new Request("https://app/error"))).rejects.toThrow("backend failure")
    await expect(application!.handle(new Request("https://app/exit"))).rejects.toThrow("Desktop backend exited (7)")
    await expect(application!.handle(new Request("https://app/empty"))).rejects.toThrow("Desktop backend exited (7)")
  } finally {
    await application?.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

it("reports backend startup failures", async () => {
  const { openDesktopBackend } = require("../electron/backend.cjs")
  await expect(openDesktopBackend(join(tmpdir(), "ai-hub-missing-backend"), "unused")).rejects.toThrow("Cannot find module")
})
