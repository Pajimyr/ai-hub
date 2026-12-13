import { fetch } from "expo/fetch"
import type { Action } from "../../desktop/src/shared/client-state"
import type { ServerEvent } from "../../desktop/src/shared/schema"

export interface Connection {
  readonly origin: string
  readonly token: string
}
export interface Profile {
  readonly firstName: string
  readonly lastName: string
  readonly nickname: string
}

export function parseConnection(address: string, key: string): Connection {
  const url = new URL(address.trim())
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Zadej HTTPS adresu AI Hubu bez cesty.")
  }
  const token = key.trim()
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Zadej párovací kód z terminálu AI Hubu.")
  return { origin: url.origin, token }
}

function endpoint(connection: Connection, path: string, workspace?: string) {
  const url = new URL(path, connection.origin)
  if (workspace) url.searchParams.set("workspace", workspace)
  return url.href
}

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function errorFor(response: Awaited<ReturnType<typeof fetch>>) {
  const body: { error?: string } | null = await response.json().catch(() => ({}))
  return new RequestError(body?.error ?? `Chyba připojení (${response.status}).`, response.status)
}

export async function request<T>(
  connection: Connection,
  path: string,
  options: { workspace?: string; method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(endpoint(connection, path, options.workspace), {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${connection.token}`,
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    redirect: "error",
  })
  if (!response.ok) throw await errorFor(response)
  return await response.json() as T
}

export function browserSource(connection: Connection, workspace?: string, thread?: string) {
  const path = thread ? `/mobile/connect?thread=${encodeURIComponent(thread)}` : "/mobile/connect"
  return {
    uri: endpoint(connection, path, workspace),
    headers: { Authorization: `Bearer ${connection.token}` },
  }
}

export async function stream(
  connection: Connection,
  workspace: string,
  dispatch: (action: Action) => void,
  signal: AbortSignal,
) {
  const response = await fetch(endpoint(connection, "/api/events", workspace), {
    headers: { authorization: `Bearer ${connection.token}`, accept: "text/event-stream" },
    redirect: "error",
    signal,
  })
  if (!response.ok) throw await errorFor(response)
  if (!response.body) throw new Error("Server neposlal stream událostí.")
  const decoder = new TextDecoder()
  const reader = response.body.getReader()
  let buffer = ""
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop() ?? ""
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n")
        if (data) dispatch(JSON.parse(data) as ServerEvent)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
