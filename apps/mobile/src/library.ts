import type { ReplicaView } from "./replica-view"

export function plainPreview(value: string): string {
  return value
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** Index once per scope; never scan all messages for every visible thread. */
export function libraryRows(
  view: Pick<ReplicaView, "threads" | "messages">,
  scope: string,
) {
  const latest = new Map<string, ReplicaView["messages"][number]>()
  for (const message of view.messages) {
    if (message.scope !== scope) continue
    const previous = latest.get(message.threadId)
    if (!previous || message.position >= previous.position)
      latest.set(message.threadId, message)
  }
  return view.threads
    .filter((thread) => thread.scope === scope)
    .map((thread) => ({
      ...thread,
      title: plainPreview(thread.title),
      preview: plainPreview(latest.get(thread.id)?.text ?? ""),
    }))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

/** Only timestamps leave the serialized thread payload; never expose its settings. */
export function threadActivity(payload: unknown): number | undefined {
  try {
    const value: unknown =
      typeof payload === "string" ? JSON.parse(payload) : payload
    if (!value || typeof value !== "object") return undefined
    const row = value as Record<string, unknown>
    const times = [row.updatedAt, row.createdAt].filter(
      (time): time is number =>
        typeof time === "number" && Number.isFinite(time) && time > 0,
    )
    return times.length ? Math.max(...times) : undefined
  } catch {
    return undefined
  }
}
