import { flushDatabase, migrateDocument, readDocument, writeDocument } from "./database.ts"
import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { AppData, DATA_VERSION, type Project, Settings, type Thread } from "../shared/schema.ts"

export const defaultSettings: Settings = {
  defaultProvider: "claude",
  defaultModel: "default",
  defaultMode: "ask",
  systemPrompt: "",
  sendKey: "enter",
  theme: "system"
}

/** The chat-only first version stored this as its whole system prompt. */
const OLD_SYSTEM_PROMPT = "You are a helpful assistant in a chat application. Answer in the user's language."

/**
 * Settings out of a file in an older shape. Threads and folders of that shape are
 * not carried over (the project model changed), but the user's preferences are.
 */
export const salvageSettings = (raw: string): Settings => {
  try {
    const parsed: unknown = JSON.parse(raw)
    const old = typeof parsed === "object" && parsed !== null && "settings" in parsed ? parsed.settings : undefined
    if (typeof old !== "object" || old === null) return defaultSettings
    const merged = { ...defaultSettings, ...old }
    const settings = Option.getOrUndefined(Schema.decodeUnknownOption(Settings)(merged))
    if (!settings) return defaultSettings
    return settings.systemPrompt === OLD_SYSTEM_PROMPT ? { ...settings, systemPrompt: "" } : settings
  } catch {
    return defaultSettings
  }
}

/** Preserve conversations from the removed offline provider without retaining a fake session. */
export const migrateLegacyHarness = (raw: string): string => {
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== "object") return raw
    if (data.settings?.defaultProvider === "demo") {
      data.settings = { ...data.settings, defaultProvider: "claude", defaultModel: "default" }
    }
    if (Array.isArray(data.threads)) data.threads = data.threads.map((thread: Record<string, unknown>) => {
      if (thread.provider !== "demo") return thread
      const { session: _session, effort: _effort, ...rest } = thread
      return { ...rest, provider: "claude", model: "default", title: `${thread.title} (Demo)` }
    })
    return JSON.stringify(data)
  } catch { return raw }
}

/** A message still "streaming" on load means the server died mid-answer. */
export const recover = (thread: Thread): Thread => {
  if (!thread.messages.some((m) => m.status === "streaming")) return thread
  const { session: _session, ...rest } = thread
  return {
    ...rest,
    messages: thread.messages.map((m) =>
      m.status === "streaming"
        ? {
          ...m,
          status: "interrupted",
          ...(m.parts
            ? {
              parts: m.parts.map((p) =>
                p.type === "tool" && p.status === "running" ? { ...p, status: "interrupted" as const } : p
              )
            }
            : {})
        }
        : m
    )
  }
}

export class Store extends Context.Service<Store, {
  readonly dataDir: string
  readonly threads: () => ReadonlyArray<Thread>
  readonly thread: (id: string) => Thread | undefined
  readonly putThread: (thread: Thread) => void
  readonly deleteThread: (id: string) => void
  readonly settings: () => Settings
  readonly projects: () => ReadonlyArray<Project>
  readonly putProjects: (projects: ReadonlyArray<Project>) => void
  readonly putSettings: (settings: Settings) => void
  readonly refresh: () => boolean
  readonly save: Effect.Effect<void>
}>()("ai-hub/Store") {}

export const migrateAppData = (dataDir: string) => migrateDocument(dataDir, "data.json", text => {
  const migrated = migrateLegacyHarness(text)
  Schema.decodeUnknownSync(Schema.fromJsonString(AppData))(migrated)
  return migrated
})

export const StoreLive = (dataDir: string, preserveRunning = false) =>
  Layer.effect(
    Store,
    Effect.gen(function*() {
      let initial: AppData = { version: DATA_VERSION, threads: [], projects: [], settings: defaultSettings }
      const content = migrateAppData(dataDir)
      if (content !== undefined) initial = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(AppData))(content)

      // A thread nobody wrote to is a leftover draft.
      const threads = new Map(
        initial.threads.filter((t) => t.messages.length > 0 || t.automation || t.session).map((t) => [t.id, preserveRunning ? t : recover(t)])
      )
      let settings = initial.settings
      let projects: ReadonlyArray<Project> = initial.projects
      let dirty = false
      let savedContent = content
      const refresh = () => {
        if (dirty) return false
        const next = readDocument(dataDir, "data.json")
        if (next === undefined || next === savedContent) return false
        const data = Schema.decodeUnknownSync(Schema.fromJsonString(AppData))(next)
        threads.clear()
        for (const thread of data.threads) threads.set(thread.id, thread)
        projects = data.projects; settings = data.settings; savedContent = next
        return true
      }
      const lock = Semaphore.makeUnsafe(1)

      const save = lock.withPermit(
        Effect.suspend(() => {
          const data: AppData = { version: DATA_VERSION, threads: [...threads.values()], settings, projects }
          return Effect.promise(async () => { const value = JSON.stringify(data); writeDocument(dataDir, "data.json", value); savedContent = value; dirty = false; await flushDatabase(dataDir) })
        })
      ).pipe(
        Effect.orDie
      )

      return {
        dataDir,
        refresh,
        threads: () => [...threads.values()],
        thread: (id) => threads.get(id),
        putThread: (thread) => { dirty = true; threads.set(thread.id, thread) },
        deleteThread: (id) => { dirty = true; threads.delete(id) },
        settings: () => settings,
        projects: () => projects,
        putProjects: (next) => {
          dirty = true
          projects = next
        },
        putSettings: (next) => {
          dirty = true
          settings = next
        },
        save
      }
    })
  )
