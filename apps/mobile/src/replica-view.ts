import { threadActivity } from "./library"
import type { MobileReplica } from "./evolu-runtime"

export type ReplicaView = {
  profile?: { firstName: string; lastName: string; nickname: string }
  workspaces: { id: string; name: string; kind: string }[]
  threads: { id: string; title: string; scope: string; updatedAt?: number }[]
  messages: {
    id: string
    threadId: string
    text: string
    role: string
    position: number
    scope: string
  }[]
  workers: { id: string; name: string; local: boolean }[]
}
// A source can arrive through more than one subscribed owner. Display each logical
// entity once, retaining scope for thread IDs that are only unique within a workspace.
const unique = <T extends { id: string }>(
  items: T[],
  key: (item: T) => string = (item) => item.id,
): T[] => [
  ...new Map(
    items.filter((item) => item.id).map((item) => [key(item), item]),
  ).values(),
]
const text = (value: unknown) => (typeof value === "string" ? value : "")

/** Project only display fields. Worker tokens, owner secrets and settings never enter UI state. */
export async function readReplicaView(
  replica: MobileReplica,
): Promise<ReplicaView> {
  await replica.refreshOwners()
  const [users, workspaces, threads, messages, workers] = await Promise.all([
    replica.rows("user"),
    replica.rows("workspace"),
    replica.rows("thread"),
    replica.rows("message"),
    replica.rows("worker"),
  ])
  const user = users.find((row) => "nickname" in row && row.nickname)
  return {
    profile:
      user && "nickname" in user
        ? {
            firstName: text(user.firstName),
            lastName: text(user.lastName),
            nickname: text(user.nickname),
          }
        : undefined,
    workspaces: unique(
      workspaces.flatMap((row) =>
        "name" in row && "kind" in row
          ? [
              {
                id: text(row.sourceId),
                name: text(row.name),
                kind: text(row.kind),
              },
            ]
          : [],
      ),
    ),
    threads: unique(
      threads.flatMap((row) =>
        "title" in row
          ? [
              {
                id: text(row.sourceId),
                title: text(row.title),
                updatedAt: threadActivity(row.payload),
                scope: text(row.scope).replace(/:data\.json:threads$/, ""),
              },
            ]
          : [],
      ),
      (item) => `${item.scope}/${item.id}`,
    ),
    messages: messages
      .flatMap((row) =>
        "threadId" in row && "text" in row && "position" in row
          ? [
              {
                id: text(row.id),
                threadId: text(row.threadId),
                text: text(row.text),
                role: text(row.role),
                position: Number(row.position),
                scope: text(row.scope).replace(/:data\.json:messages$/, ""),
              },
            ]
          : [],
      )
      .sort((a, b) => a.position - b.position),
    workers: workers.flatMap((row) =>
      "backendId" in row
        ? [
            {
              id: text(row.backendId),
              name: text(row.name),
              local: row.local === 1,
            },
          ]
        : [],
    ),
  }
}
