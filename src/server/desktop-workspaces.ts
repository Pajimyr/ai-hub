import { join } from "node:path"
import { createApplication } from "./application.ts"
import { readToken } from "./token.ts"

/** A desktop opens only the signed-in identity. Other users' directories are
 * never scanned or opened. Shared data arrives through Evolu transports. */
export class DesktopWorkspaces {
  private application?: ReturnType<typeof createApplication>
  private token = ""
  constructor(private readonly directory: string) {}
  async open(ownerId: string) {
    const directory = join(this.directory, "accounts", ownerId)
    this.token = readToken(directory)
    this.application = createApplication(directory, this.token)
    await this.application.ready()
    const hub = await this.application.hub()
    // Remove credentials provisioned by the former same-PC account discovery.
    hub.disk.value.accounts = hub.disk.value.accounts.filter(account => account.id === ownerId)
    // A restored account can arrive before the token metadata. Authenticate
    // internal requests with the account token accepted by the workspace guard.
    this.token = hub.disk.value.accounts[0]?.token ?? this.token
    hub.disk.save()
  }
  async handle(_ownerId: string, request: Request) {
    if (!this.application) return new Response(null, { status: 401 })
    const url = new URL(request.url), headers = new Headers(request.headers)
    headers.set("host", "127.0.0.1")
    headers.set("cookie", `aihub_token=${this.token}`)
    headers.delete("origin")
    if (url.pathname === "/api/workspaces/action" && request.method === "POST") {
      const input = await request.clone().json() as { op?: string }
      if (["account", "invite", "accept"].includes(input.op ?? "")) return Response.json({ error: "Použij přenosnou pozvánku do workspace." }, { status: 400 })
    }
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer()
    const response = await this.application.handle(new Request(`http://127.0.0.1${url.pathname}${url.search}`, { method: request.method, headers, body, signal: request.signal }))
    if (url.pathname === "/api/workspaces" && request.method === "GET" && response.ok) {
      const view = await response.json()
      view.invitations = []
      view.remoteSharing = true
      return Response.json(view)
    }
    return response
  }
  async close() { await this.application?.dispose(); this.application = undefined }
}
