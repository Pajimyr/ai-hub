import { createHash } from "node:crypto"
import { createServer } from "node:http"
import type { Duplex } from "node:stream"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { relayUrls } from "../src/shared/evolu/relays.ts"
import { openStorage } from "../src/server/evolu/storage.ts"

const wait = async (predicate: () => boolean) => {
    const deadline = Date.now() + 5000
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error("Relay connection did not reach expected state")
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }

it("validates relay URLs, normalizes duplicates and accepts an empty offline configuration", () => {
  expect(relayUrls([])).toEqual([])
  expect(relayUrls([" wss://relay.example.com "])).toEqual(["wss://relay.example.com/"])
  expect(() => relayUrls(["wss://relay.example.com", "wss://relay.example.com/"])).toThrow("už je")
  expect(() => relayUrls(["not a URL"])).toThrow("platná")
  expect(() => relayUrls(["wss://relay.example.com/?ownerId=foreign"])).toThrow("platná")
})

it("connects real Evolu owners to configured relays, persists across restart and disconnects without deleting data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-relays-"))
  const server = createServer()
  const sockets = new Set<Duplex>()
  const requests: string[] = []
  server.on("upgrade", (request, socket) => {
    requests.push(request.url ?? "")
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    const accept = createHash("sha1").update(String(request.headers["sec-websocket-key"]) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    socket.on("data", data => { if ((data[0]! & 15) === 8) socket.end(Buffer.from([0x88, 0])) })
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing test port")
  const url = `ws://127.0.0.1:${address.port}/`
  vi.stubEnv("AI_HUB_DEFAULT_RELAYS", JSON.stringify([url]))
  let storage = await openStorage(directory)

  try {
    expect(await storage.getRelays()).toEqual([url])
    await storage.write("local", "data.json", JSON.stringify({ projects: [{ id: "one", name: "Retained project", path: directory }], threads: [], settings: { theme: "dark", sendKey: "enter", systemPrompt: "" } }))
    expect(await storage.setRelays([url])).toEqual([url])
    await wait(() => new Set(requests).size >= 3) // AppOwner, workspace SharedOwner, settings shard.
    expect(requests.every(path => new URL(path, url).searchParams.has("ownerId"))).toBe(true)
    await expect(storage.setRelays(["invalid"])).rejects.toThrow("platná")
    expect(await storage.getRelays()).toEqual([url])
    await storage.close()
    const before = requests.length
    storage = await openStorage(directory)
    expect(await storage.getRelays()).toEqual([url])
    await wait(() => requests.length >= before + 3)
    await storage.setRelays([])
    await wait(() => sockets.size === 0)
    expect(await storage.read("local", "data.json")).toContain("Retained project")
    await storage.close()
    storage = await openStorage(directory)
    expect(await storage.getRelays()).toEqual([])
    expect(await storage.read("local", "data.json")).toContain("Retained project")
  } finally {
    await storage.close()
    for (const socket of sockets) socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  }
}, 20_000)
