import { OwnerSecret } from "@evolu/common"
import { relayUrls } from "../../shared/evolu/relays.ts"

const prefix = "aihub-workspace-v1."
export interface WorkspaceInvitation {
  workspaceId: string
  name: string
  secret: Uint8Array
  relays: string[]
}
export function encodeInvitation(invitation: WorkspaceInvitation): string {
  return prefix + Buffer.from(JSON.stringify({ ...invitation, secret: Buffer.from(invitation.secret).toString("base64url") })).toString("base64url")
}
export function decodeInvitation(value: unknown): WorkspaceInvitation {
  try {
    if (typeof value !== "string" || value.length > 32_000 || !value.trim().startsWith(prefix)) throw new Error()
    const data = JSON.parse(Buffer.from(value.trim().slice(prefix.length), "base64url").toString("utf8"))
    if (typeof data.workspaceId !== "string" || !/^[\w-]{1,128}$/.test(data.workspaceId) || data.workspaceId === "local") throw new Error()
    if (typeof data.name !== "string" || !data.name.trim() || data.name.length > 100 || typeof data.secret !== "string") throw new Error()
    const secret = OwnerSecret.fromUnknown(new Uint8Array(Buffer.from(data.secret, "base64url")))
    const relays = relayUrls(data.relays)
    if (!secret.ok || !relays.length) throw new Error()
    return { workspaceId: data.workspaceId, name: data.name.trim(), secret: secret.value, relays }
  } catch { throw new Error("Neplatná pozvánka do workspace.") }
}
