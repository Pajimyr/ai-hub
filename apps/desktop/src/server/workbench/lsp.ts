import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { WorkbenchError } from "./files.ts"

const require = createRequire(import.meta.url)
/** Nobody asked for messages this long: the editor was closed without saying so. */
const IDLE = 3 * 60_000
const MAX_SESSIONS = 12
const MAX_QUEUE = 5000

interface Server {
  readonly id: string
  readonly command: readonly string[]
  /** Merged into the editor's `initialize` request. */
  readonly initializationOptions?: Record<string, unknown>
}

/** A package's executable started with this very Node, so PATH (systemd, nvm) does not matter. */
const bundled = (pkg: string, bin: string, ...args: string[]): string[] | undefined => {
  try {
    const manifest = require.resolve(`${pkg}/package.json`)
    const entry = (JSON.parse(readFileSync(manifest, "utf8")) as { bin?: string | Record<string, string> }).bin
    const file = typeof entry === "string" ? entry : entry?.[bin]
    return file ? [process.execPath, join(dirname(manifest), file), ...args] : undefined
  } catch {
    return undefined
  }
}

/** Language servers installed on the machine, also in the usual per-user places a service PATH misses. */
const installed = (name: string, ...args: string[]): string[] | undefined => {
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".cargo", "bin"), join(homedir(), "go", "bin"), join(homedir(), ".local", "bin")]
  const found = dirs.find((dir) => dir && existsSync(join(dir, name)))
  return found ? [join(found, name), ...args] : undefined
}

/**
 * TypeScript 7 serves LSP itself (`tsc --lsp --stdio`). The project's own one wins when it is new enough,
 * so the editor agrees with its compiler; older projects get the bundled one.
 */
const typescript = (root: string): string[] | undefined => {
  const local = join(root, "node_modules", "typescript")
  try {
    const { version } = JSON.parse(readFileSync(join(local, "package.json"), "utf8")) as { version?: string }
    if (Number(version?.split(".")[0]) >= 7) return [process.execPath, join(local, "bin", "tsc"), "--lsp", "--stdio"]
  } catch {
    // No local TypeScript.
  }
  return bundled("typescript", "tsc", "--lsp", "--stdio")
}

const pick = (id: string, command: string[] | undefined, initializationOptions?: Record<string, unknown>): Server | undefined =>
  command ? { id, command, ...(initializationOptions ? { initializationOptions } : {}) } : undefined

export const serverFor = (language: string, root: string): Server | undefined => {
  switch (language) {
    case "typescript":
    case "typescriptreact":
    case "javascript":
    case "javascriptreact":
      return pick("typescript", typescript(root))
    case "python":
      return pick("python", bundled("pyright", "pyright-langserver", "--stdio") ?? installed("basedpyright-langserver", "--stdio") ?? installed("pylsp"))
    case "php":
      return pick("php", bundled("intelephense", "intelephense", "--stdio"), { storagePath: join(homedir(), ".cache", "ai-hub", "intelephense") })
    case "css":
    case "scss":
    case "less":
      return pick("css", bundled("vscode-langservers-extracted", "vscode-css-language-server", "--stdio"))
    case "html":
      return pick("html", bundled("vscode-langservers-extracted", "vscode-html-language-server", "--stdio"))
    case "json":
    case "jsonc":
      return pick("json", bundled("vscode-langservers-extracted", "vscode-json-language-server", "--stdio"))
    case "rust":
      return pick("rust", installed("rust-analyzer"))
    case "c":
    case "cpp":
      return pick("c", installed("clangd"))
    case "go":
      return pick("go", installed("gopls"))
    case "vue":
      return pick("vue", installed("vue-language-server", "--stdio"))
    default:
      return undefined
  }
}

/** Splits the server's stdout into JSON-RPC messages framed by Content-Length headers. */
export class Framer {
  private buffer = Buffer.alloc(0)
  push(chunk: Buffer, emit: (message: string) => void) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    for (;;) {
      const end = this.buffer.indexOf("\r\n\r\n")
      if (end < 0) return
      const length = Number(/content-length:\s*(\d+)/i.exec(this.buffer.subarray(0, end).toString("ascii"))?.[1])
      if (!Number.isFinite(length)) {
        // Not a header: drop it rather than stall forever.
        this.buffer = this.buffer.subarray(end + 4)
        continue
      }
      if (this.buffer.length < end + 4 + length) return
      emit(this.buffer.subarray(end + 4, end + 4 + length).toString("utf8"))
      this.buffer = this.buffer.subarray(end + 4 + length)
    }
  }
}
export const frame = (message: string) => {
  const body = Buffer.from(message, "utf8")
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body])
}

interface Session {
  readonly process: ChildProcessWithoutNullStreams
  readonly server: Server
  readonly queue: string[]
  waiter?: () => void
  seen: number
  closed: boolean
  /** End of stderr, shown when the server dies, e.g. a rustup shim without its component. */
  log: string
  failure?: string
}

/** Language servers of open editors; the editor talks to them through send and long-poll. */
export class LspSessions {
  private readonly sessions = new Map<string, Session>()
  private readonly sweeper: ReturnType<typeof setInterval>

  constructor() {
    this.sweeper = setInterval(() => {
      for (const [id, session] of this.sessions) if (Date.now() - session.seen > IDLE) this.close(id)
    }, 30_000)
    this.sweeper.unref?.()
  }

  open(root: string, language: string) {
    const server = serverFor(language, root)
    if (!server) throw new WorkbenchError(404, `Pro jazyk ${language} není na workeru žádný LSP server`)
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions].toSorted((a, b) => a[1].seen - b[1].seen)[0]
      if (oldest) this.close(oldest[0])
    }
    const [command, ...args] = server.command
    const child = spawn(command!, args, { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, NODE_OPTIONS: "" } })
    const id = randomUUID()
    const session: Session = { process: child, server, queue: [], seen: Date.now(), closed: false, log: "" }
    const framer = new Framer()
    child.stdout.on("data", (chunk: Buffer) => framer.push(chunk, (message) => {
      if (session.queue.length < MAX_QUEUE) session.queue.push(message)
      session.waiter?.()
    }))
    // Language servers log to stderr; only its end matters, and only if the server dies.
    child.stderr.on("data", (chunk: Buffer) => { session.log = (session.log + chunk.toString()).slice(-2000) })
    const end = (failure?: string) => {
      if (failure && !session.closed) session.failure = failure
      session.closed = true
      session.waiter?.()
    }
    child.on("exit", (code) => end(code ? `${server.id} server skončil (${code}): ${session.log.trim().split("\n").at(-1) ?? ""}`.trim() : undefined))
    child.on("error", (error) => end(`${server.id} server nejde spustit: ${error.message}`))
    child.stdin.on("error", () => {})
    this.sessions.set(id, session)
    return { session: id, server: server.id, rootUri: pathToFileURL(root).href }
  }

  private get(id: string) {
    const session = this.sessions.get(id)
    if (!session) throw new WorkbenchError(410, "LSP session skončila")
    session.seen = Date.now()
    return session
  }

  send(id: string, messages: readonly string[]) {
    const session = this.get(id)
    if (session.closed) throw new WorkbenchError(410, "LSP server skončil")
    for (const raw of messages) session.process.stdin.write(frame(this.prepare(session, raw)))
  }

  /** The editor's `initialize` gets what this server needs, e.g. which tsserver to use. */
  private prepare(session: Session, raw: string) {
    if (!session.server.initializationOptions || !raw.includes('"initialize"')) return raw
    const message = JSON.parse(raw) as { method?: string; params?: { initializationOptions?: Record<string, unknown> } }
    if (message.method !== "initialize" || !message.params) return raw
    message.params.initializationOptions = { ...session.server.initializationOptions, ...message.params.initializationOptions }
    return JSON.stringify(message)
  }

  async poll(id: string, wait = 20_000) {
    const session = this.get(id)
    if (!session.queue.length && !session.closed)
      await new Promise<void>((done) => {
        const timer = setTimeout(finish, Math.min(Math.max(0, wait), 25_000))
        function finish() {
          clearTimeout(timer)
          if (session.waiter === finish) session.waiter = undefined
          done()
        }
        session.waiter = finish
      })
    session.seen = Date.now()
    const messages = session.queue.splice(0)
    if (session.closed && !messages.length) this.sessions.delete(id)
    return { messages, ...(session.closed ? { closed: true, ...(session.failure ? { error: session.failure } : {}) } : {}) }
  }

  close(id: string) {
    const session = this.sessions.get(id)
    if (!session) return
    this.sessions.delete(id)
    session.closed = true
    session.waiter?.()
    session.process.stdin.end()
    // A polite exit first; servers that ignore stdin closing are killed.
    setTimeout(() => session.process.kill(), 2000).unref?.()
  }

  dispose() {
    clearInterval(this.sweeper)
    for (const id of this.sessions.keys()) this.close(id)
  }
}
