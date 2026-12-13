import { id, Int, Json, NonEmptyTrimmedString100, nullOr, SqliteBoolean, String } from "@evolu/common"

export const WorkerId = id("Worker")
export type WorkerId = typeof WorkerId.Output

// A worker is personal data owned by the user's AppOwner.
export const workerSchema = {
  worker: {
    id: WorkerId,
    userId: id("User"),
    name: NonEmptyTrimmedString100,
    backendId: nullOr(String),
    endpoint: nullOr(String),
    local: SqliteBoolean,
    enabled: SqliteBoolean,
    capacity: Int,
    roots: Json,
    providers: Json,
    os: nullOr(String)
  }
}
