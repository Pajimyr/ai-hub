import { LSPClient, LSPPlugin, Workspace, languageServerExtensions, jumpToDefinition, type Transport, type WorkspaceFile } from "@codemirror/lsp-client"
import { StateEffect, StateField, type Text, type TransactionSpec } from "@codemirror/state"
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view"
import { languageOf } from "../../shared/workbench.ts"
import { workbenchRequest, WorkbenchRequestError } from "./store.ts"

/** Requests go through the Hub to the worker; the first ones of a big project take a while. */
const TIMEOUT = 20_000

export const fileUri = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`
export const uriPath = (uri: string) => decodeURIComponent(new URL(uri).pathname)

/**
 * Carries JSON-RPC between the editor and a language server on the worker: messages out are batched
 * into one request, messages in arrive by long-polling.
 */
class HubTransport implements Transport {
  private readonly handlers = new Set<(message: string) => void>()
  private outbox: string[] = []
  private flushing = false
  closed = false

  constructor(private readonly threadId: string, private readonly session: string, private readonly onClose: (error?: string) => void) {
    void this.poll()
  }

  send(message: string) {
    if (this.closed) throw new Error("Spojení s LSP serverem skončilo")
    this.outbox.push(message)
    if (!this.flushing) queueMicrotask(() => void this.flush())
    this.flushing = true
  }

  private async flush() {
    while (this.outbox.length && !this.closed) {
      const messages = this.outbox
      this.outbox = []
      await workbenchRequest(this.threadId, { op: "lsp-send", session: this.session, messages }).catch((error: unknown) => this.close(error))
    }
    this.flushing = false
  }

  subscribe(handler: (message: string) => void) {
    this.handlers.add(handler)
  }

  unsubscribe(handler: (message: string) => void) {
    this.handlers.delete(handler)
  }

  private async poll() {
    while (!this.closed) {
      try {
        const result = await workbenchRequest(this.threadId, { op: "lsp-poll", session: this.session, wait: 20_000 })
        for (const message of result.messages) this.receive(message)
        if (result.closed) this.close(result.error)
      } catch (error) {
        // A dropped connection is retried; a session the worker no longer has is over.
        if (error instanceof WorkbenchRequestError && [404, 409, 410, 501].includes(error.status)) this.close(error)
        else await new Promise((done) => setTimeout(done, 1500))
      }
    }
  }

  /** Servers ask the editor for settings and registrations; plain answers keep them going. */
  private receive(raw: string) {
    const message = JSON.parse(raw) as { id?: number | string; method?: string; params?: { items?: unknown[] } }
    if (message.method && message.id !== undefined) {
      const result =
        message.method === "workspace/configuration" ? (message.params?.items ?? []).map(() => null)
        : ["client/registerCapability", "client/unregisterCapability", "window/workDoneProgress/create"].includes(message.method) ? null
        : undefined
      if (result !== undefined) {
        this.send(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }))
        return
      }
    }
    for (const handler of this.handlers) handler(raw)
  }

  close(error?: unknown) {
    if (this.closed) return
    this.closed = true
    this.onClose(error === undefined ? undefined : error instanceof Error ? error.message : String(error))
    void workbenchRequest(this.threadId, { op: "lsp-close", session: this.session }).catch(() => {})
  }
}

class OpenFile implements WorkspaceFile {
  constructor(public uri: string, public languageId: string, public version: number, public doc: Text, public view: EditorView) {}
  getView() {
    return this.view
  }
}

/**
 * The editor has one view whose state changes with the tab, so a file is open on the server while
 * its tab is shown. Jumps to another file open it in a tab through `display`.
 */
class TabsWorkspace extends Workspace {
  files: OpenFile[] = []
  private versions = new Map<string, number>()

  constructor(client: LSPClient, private readonly display: (path: string) => Promise<EditorView | null>) {
    super(client)
  }

  private next(uri: string) {
    const version = (this.versions.get(uri) ?? -1) + 1
    this.versions.set(uri, version)
    return version
  }

  syncFiles() {
    const updates = []
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view)
      if (!plugin) continue
      const changes = plugin.unsyncedChanges
      if (changes.empty) continue
      updates.push({ changes, file, prevDoc: file.doc })
      file.doc = file.view.state.doc
      file.version = this.next(file.uri)
      plugin.clear()
    }
    return updates
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    const existing = this.getFile(uri) as OpenFile | null
    if (existing) {
      this.files = this.files.filter((file) => file !== existing)
      this.client.didClose(uri)
    }
    const file = new OpenFile(uri, languageId, this.next(uri), view.state.doc, view)
    this.files.push(file)
    this.client.didOpen(file)
  }

  closeFile(uri: string, view: EditorView) {
    const file = this.getFile(uri) as OpenFile | null
    if (!file || file.view !== view) return
    this.files = this.files.filter((item) => item !== file)
    this.client.didClose(uri)
  }

  updateFile(uri: string, update: TransactionSpec) {
    this.getFile(uri)?.getView()?.dispatch(update)
  }

  displayFile(uri: string) {
    return this.display(uriPath(uri))
  }
}

/** How each thread's editor shows a file a jump leads to; set by the mounted panel. */
const displays = new Map<string, (path: string) => Promise<EditorView | null>>()
export const setDisplay = (threadId: string, display: ((path: string) => Promise<EditorView | null>) | undefined) => {
  if (display) displays.set(threadId, display)
  else displays.delete(threadId)
}

interface Connection {
  readonly client: Promise<LSPClient>
  /** Why the server is not available, once known. */
  error?: string
}
const connections = new Map<string, Connection>()

/** The language server for a file, shared by all tabs of the thread in the same language. */
export function clientFor(threadId: string, root: string, path: string, onError: (message: string) => void) {
  const language = languageOf(path)
  if (!language) return undefined
  const key = `${threadId}\n${root}\n${language}`
  let connection = connections.get(key)
  if (!connection) {
    const created: Connection = {
      client: (async () => {
        const opened = await workbenchRequest(threadId, { op: "lsp-open", root, language })
        // The same server answers for related languages (TypeScript and JavaScript).
        const client = new LSPClient({
          rootUri: opened.rootUri,
          timeout: TIMEOUT,
          workspace: (lsp) => new TabsWorkspace(lsp, (target) => displays.get(threadId)?.(target) ?? Promise.resolve(null)),
          extensions: languageServerExtensions()
        })
        client.connect(new HubTransport(threadId, opened.session, (error) => {
          connections.delete(key)
          if (error) onError(`LSP (${opened.server}): ${error}`)
        }))
        return client
      })()
    }
    created.client.catch((error: unknown) => {
      connections.delete(key)
      created.error = error instanceof Error ? error.message : String(error)
      onError(created.error)
    })
    connections.set(key, created)
    connection = created
  }
  return { language, client: connection.client }
}

/** Ctrl/Cmd+click jumps to the definition of what was clicked, like in VS Code. */
export const clickToDefinition = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey) || !LSPPlugin.get(view)) return false
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (position === null) return false
    event.preventDefault()
    view.dispatch({ selection: { anchor: position } })
    return jumpToDefinition(view)
  }
})

const setLink = StateEffect.define<{ from: number; to: number } | null>()
const linkMark = Decoration.mark({ class: "cm-definition-link" })
const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(links, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setLink)) return effect.value ? Decoration.set([linkMark.range(effect.value.from, effect.value.to)]) : Decoration.none
    return links.map(transaction.changes)
  },
  provide: (field) => EditorView.decorations.from(field)
})
/** Where the pointer last was, so pressing Ctrl over a word lights it up without moving the mouse. */
const pointers = new WeakMap<EditorView, { x: number; y: number }>()
const showLink = (view: EditorView, held: boolean) => {
  const pointer = pointers.get(view)
  const position = held && pointer && LSPPlugin.get(view) ? view.posAtCoords(pointer) : null
  const word = position === null ? null : view.state.wordAt(position)
  const current = view.state.field(linkField).iter()
  const same = word ? current.value !== null && current.from === word.from && current.to === word.to : current.value === null
  if (!same) view.dispatch({ effects: setLink.of(word ? { from: word.from, to: word.to } : null) })
}

/** While Ctrl/Cmd is held, the word under the pointer looks like a link to its definition, as in VS Code. */
export const definitionHint = [
  linkField,
  EditorView.domEventHandlers({
    mousemove(event, view) {
      pointers.set(view, { x: event.clientX, y: event.clientY })
      showLink(view, event.ctrlKey || event.metaKey)
      return false
    },
    mouseleave(_event, view) {
      pointers.delete(view)
      showLink(view, false)
      return false
    },
    keydown(event, view) {
      if (event.key === "Control" || event.key === "Meta") showLink(view, true)
      return false
    },
    keyup(event, view) {
      if (event.key === "Control" || event.key === "Meta") showLink(view, false)
      return false
    },
    blur(_event, view) {
      showLink(view, false)
      return false
    }
  })
]

/** Closes the language servers of a thread, e.g. when its panel goes away for good. */
export function disconnectThread(threadId: string) {
  for (const [key, connection] of connections)
    if (key.startsWith(`${threadId}\n`)) {
      connections.delete(key)
      void connection.client.then((client) => client.disconnect()).catch(() => {})
    }
}
