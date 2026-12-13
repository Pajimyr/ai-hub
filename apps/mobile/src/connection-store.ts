import type { WorkerConnection } from "./worker-client"

export type StoredConnection = WorkerConnection & { workspaceId: string }
export type Connections = { version: 2; connections: Record<string, StoredConnection> }

const isConnection = (value: unknown): value is StoredConnection => {
  if (!value || typeof value !== "object") return false
  const connection = value as Partial<StoredConnection>
  return typeof connection.workspaceId === "string" &&
    typeof connection.endpoint === "string" && typeof connection.token === "string"
}

/** Read the deployed single connection without changing its token or pending receipt. */
export function parseConnections(value: string | null): Connections {
  const vault: Connections = { version: 2, connections: Object.create(null) }
  if (!value) return vault
  const parsed = JSON.parse(value)
  if (parsed?.version === 2 && parsed.connections && !Array.isArray(parsed.connections) && typeof parsed.connections === "object") {
    for (const [key, connection] of Object.entries(parsed.connections)) {
      if (!isConnection(connection) || key !== connection.workspaceId)
        throw new Error("Uložené připojení workeru má neplatný workspace.")
      vault.connections[key] = connection
    }
  } else if (isConnection(parsed)) {
    vault.connections[parsed.workspaceId] = parsed
  } else {
    // Never overwrite an unreadable vault with an empty map during a later save.
    throw new Error("Uložené připojení workeru má neznámý formát.")
  }
  return vault
}
