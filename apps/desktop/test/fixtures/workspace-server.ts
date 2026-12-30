import { initializeDatabase, flushDatabase } from "../../src/server/database.ts"
import { createServer } from "node:http"
import { Readable } from "node:stream"
import { Layer } from "effect"
import { createApplication } from "../../src/server/application.ts"
import { HarnessRuntime } from "../../src/server/harness/index.ts"
import { readToken } from "../../src/server/token.ts"
import { fixtureRuntime } from "./harness.ts"
const directory = process.env.AI_HUB_DATA!
await initializeDatabase(directory)
const token = readToken(directory)
await flushDatabase(directory)
const app = createApplication(directory, token, Layer.succeed(HarnessRuntime, fixtureRuntime))
const server = createServer(async (incoming, outgoing) => {
  const controller = new AbortController()
  outgoing.on("close", () => controller.abort())
  const request = new Request(`http://${incoming.headers.host}${incoming.url}`, {
    method: incoming.method,
    headers: incoming.headers as Record<string, string>,
    signal: controller.signal,
    ...(["GET", "HEAD"].includes(incoming.method!) ? {} : { body: Readable.toWeb(incoming) as ReadableStream<Uint8Array>, duplex: "half" })
  })
  const response = await app.handle(request)
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  if (response.body) Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>).pipe(outgoing)
  else outgoing.end()
})
await app.ready()
server.listen(Number(process.env.PORT), "127.0.0.1", () => console.log("Workspace fixture ready"))
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { server.closeAllConnections(); server.close(); void app.dispose().then(() => process.exit()) })
