import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { isRecord, str, num, killTree, type JsonRecord } from "../runtime.ts"

/** A `codex app-server` process speaking JSON lines over stdio. */
export type CodexDiscoveryOptions = { binaryPath?: string; env?: NodeJS.ProcessEnv; configOverrides?: readonly string[] }
const connect = (cwd: string, options?: CodexDiscoveryOptions) => {
  const child = spawn(/* turbopackIgnore: true */ options?.binaryPath || "codex", [...(options?.configOverrides ?? []).flatMap(value => ["-c", value]), "app-server"], { cwd, ...(options?.env ? { env: options.env } : {}), detached: true, stdio: ["pipe", "pipe", "pipe"] })

  let stderr = ""
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  child.stdin.on("error", () => {})

  const send = (message: unknown) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`)
  }
  let nextId = 0
  let failure: Error | undefined
  const pending = new Map<number, { resolve: (value: JsonRecord) => void; reject: (error: Error) => void }>()
  const call = (method: string, params: unknown) =>
    new Promise<JsonRecord>((resolve, reject) => {
      if (failure) return reject(failure)
      const id = ++nextId
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })

  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(message)) return
    if (typeof message.method === "string") {
      if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: "Discovery does not accept server requests" } })
      return
    }
    const waiting = pending.get(num(message.id))
    if (!waiting) return
    pending.delete(num(message.id))
    if (isRecord(message.error)) waiting.reject(new Error(str(message.error.message)))
    else waiting.resolve(isRecord(message.result) ? message.result : {})
  })

  const fail = (reason: string) => {
    const error = new Error([reason, stderr.trim()].filter(Boolean).join("\n"))
    failure = error
    for (const waiting of pending.values()) waiting.reject(error)
    pending.clear()
  }
  child.on("error", (error) => fail(error.message))
  child.on("exit", (code) => fail(`codex app-server skončil (kód ${code})`))

  let stopped: Promise<void> | undefined
  return {
    call,
    stop: () => {
      fail("Codex discovery bylo ukončeno")
      return stopped ??= killTree(child)
    },
    initialize: async () => {
      await call("initialize", {
        clientInfo: { name: "ai-hub", title: "ai-hub", version: "0.1.0" },
        capabilities: null
      })
      send({ method: "initialized" })
    }
  }
}


/** Read-only discovery for features absent from the SDK. No turns run on this transport. */
export const queryCodex = async (cwd: string, method: "model/list" | "skills/list" | "config/read", params: unknown, signal?: AbortSignal, options?: CodexDiscoveryOptions): Promise<JsonRecord> => {
  signal?.throwIfAborted()
  const connection = connect(cwd, options)
  const stop = () => { void connection.stop() }
  const timeout = setTimeout(stop, 15_000)
  signal?.addEventListener("abort", stop, { once: true })
  try {
    await connection.initialize()
    return await connection.call(method, params)
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", stop)
    await connection.stop()
  }
}
