export type StorageCommand =
  | { action: "exportInvitation"; directory: string; workspaceId: string; name: string }
  | { action: "importInvitation"; directory: string; code: unknown; accountId: string; name: string }
  | { action: "getRelays"; directory: string }
  | { action: "setRelays"; directory: string; urls: unknown }
  | { action: "read"; directory: string; name: string }
  | { action: "write"; directory: string; name: string; value: string }
  | { action: "saveAttachment"; directory: string; thread: string; id: string; name: string; bytes: Uint8Array }
  | { action: "readAttachment"; directory: string; thread: string; id: string }
  | { action: "deleteAttachments"; directory: string; thread: string }
  | { action: "flush" | "close" | "initialize"; directory: string }
export type StorageReply = { ok: true; value: unknown } | { ok: false; error: string }
