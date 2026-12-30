import * as E from "@evolu/common-mobile"
import { Schema } from "effect"
import { Message, Thread, type HarnessId, type PermissionMode } from "../../desktop/src/shared/schema"
import { storageRecordId, storageJson } from "../../desktop/src/shared/evolu/records"
import type { storageSchema } from "../../desktop/src/shared/evolu/storageSchema"

type Row = Record<string, unknown>
type Table = keyof typeof storageSchema
export type NativeTurn = { workspaceId: string; threadId: string; runId: string; provider: HarnessId; model: string; cwd: string; mode: PermissionMode; prompt: string; createdAt: number }
export function conversationWriter(ownerId: string, rows: (table: Table) => Promise<readonly Row[]>, put: (table: "thread" | "message", row: Row, owner: E.SharedOwner) => Promise<void>) {
  return async (turn: NativeTurn, answer: { text: string; status: "streaming" | "done" | "interrupted" | "error"; sessionId?: string; error?: string }) => {
    const workspaceId = storageRecordId("workspace", turn.workspaceId)
    const access = (await rows("workspaceAccess")).find(row => row.workspaceId === workspaceId)
    if (!(access?.secret instanceof Uint8Array)) throw new Error("Workspace keys are not restored yet")
    const own = E.createSharedOwner(E.OwnerSecret.orThrow(access.secret))
    const workspace = (await rows("workspace")).find(row => row.id === workspaceId && row.ownerId === own.id)
    const member = (await rows("workspaceMember")).find(row => row.workspaceId === workspaceId && row.accountId === ownerId && row.ownerId === own.id)
    if (!workspace || !member || !["owner", "admin", "member"].includes(String(member.role))) throw new Error("Workspace membership is required")
    const modes = ["plan", "ask", "auto-edit", "full"]
    const maximum = modes.indexOf(String(workspace.maxMode))
    if (maximum < 0 || modes.indexOf(turn.mode) > maximum) throw new Error("Turn exceeds workspace permission mode")
    const scope = turn.workspaceId === "local" ? "local" : `workspaces/${turn.workspaceId}`
    const partition = `${scope}:data.json`
    const threads = (await rows("thread")).filter(row => row.scope === `${partition}:threads`)
    const messages = (await rows("message")).filter(row => row.scope === `${partition}:messages`)
    const previous = threads.find(row => row.sourceId === turn.threadId)
    if (previous?.isDeleted === E.sqliteTrue) throw new Error("Deleted conversations are not restored by a worker")
    const payload = previous?.payload ? JSON.parse(String(previous.payload)) as Row : {}
    const userId = `${turn.runId}_user`, replyId = `${turn.runId}_assistant`
    const previousUser = messages.find(row => row.sourceId === userId)
    const previousReply = messages.find(row => row.sourceId === replyId)
    if (previousUser?.isDeleted === E.sqliteTrue || previousReply?.isDeleted === E.sqliteTrue) throw new Error("Deleted messages are not restored by a worker")
    const createdAt = previousUser?.payload ? Number((JSON.parse(String(previousUser.payload)) as Row).createdAt) : turn.createdAt
    const { session: previousSession, ...previousPayload } = payload
    const matchingSession = previousSession && typeof previousSession === "object" && (previousSession as Row).provider === turn.provider && (previousSession as Row).cwd === turn.cwd ? previousSession : undefined
    const thread = Schema.decodeUnknownSync(Thread)({ ...previousPayload, id: turn.threadId, title: payload.title ?? turn.prompt.slice(0, 80), provider: turn.provider,
      model: turn.model, cwd: turn.cwd, mode: turn.mode, createdAt: payload.createdAt ?? createdAt, updatedAt: Math.max(Number(payload.updatedAt ?? 0), createdAt), messages: [],
      ...(matchingSession ? { session: matchingSession } : {}),
      ...(answer.sessionId ? { session: { provider: turn.provider, id: answer.sessionId, cwd: turn.cwd } } : {}) })
    const { messages: _messages, ...threadPayload } = thread
    const user = Schema.decodeUnknownSync(Message)({ id: userId, role: "user", text: turn.prompt, createdAt, status: "done" })
    const assistant = Schema.decodeUnknownSync(Message)({ id: replyId, role: "assistant", text: answer.text, createdAt, status: answer.status, provider: turn.provider, model: turn.model, ...(answer.error ? { error: answer.error } : {}) })
    const max = (values: readonly Row[], field: string) => Math.max(-1, ...values.map(row => Number(row[field] ?? -1)))
    const position = previousUser?.position ?? max(messages.filter(row => row.threadId === turn.threadId), "position") + 1
    const ordinal = previousUser?.ordinal ?? max(messages, "ordinal") + 1
    const changes: ["thread" | "message", Row][] = [["thread", {
      id: storageRecordId("thread", `${partition}:threads:${turn.threadId}`), scope: `${partition}:threads`, sourceId: turn.threadId,
      ordinal: previous?.ordinal ?? max(threads, "ordinal") + 1, title: thread.title, projectId: thread.projectId ?? null, payload: storageJson(threadPayload), isDeleted: E.sqliteFalse
    }], ...[user, assistant].map((message, index): ["message", Row] => ["message", {
      id: storageRecordId("message", `${partition}:messages:${message.id}`), scope: `${partition}:messages`, sourceId: message.id,
      ordinal: index === 1 ? previousReply?.ordinal ?? Number(ordinal) + 1 : ordinal,
      position: index === 1 ? previousReply?.position ?? Number(position) + 1 : position,
      threadId: turn.threadId, role: message.role, text: message.text,
      payload: storageJson({ ...message, threadId: turn.threadId, position: index === 1 ? previousReply?.position ?? Number(position) + 1 : position }), isDeleted: E.sqliteFalse
    }])]
    for (const [table, row] of changes) {
      const existing = (table === "thread" ? threads : messages).find(candidate => candidate.id === row.id)
      if (existing?.payload === row.payload) continue
      await put(table, row, own)
    }
  }
}
