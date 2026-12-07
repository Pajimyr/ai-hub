import type { Message, Part, ProjectInfo, Settings, Thread } from "./schema.ts"
import type { ResourceConfig } from "./workspaces.ts"

/** Signed by the backend. `issuedAt` increases for each new projection revision. */
export interface ProjectionManifest {
  readonly version: 1
  readonly installationId: string
  readonly workspaceId: string
  readonly accountId: string
  readonly issuedAt: number
  readonly threads: Readonly<Record<string, string>>
  readonly catalog: string
}

export interface ProjectionMcp {
  readonly name: string
  readonly url?: string
  readonly requiresLocalConfiguration: boolean
}

export interface ProjectionSkill {
  readonly name: string
  readonly source: string
  readonly revision: string
}

export interface ProjectionCatalog {
  readonly settings: Settings
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly mcps: ReadonlyArray<ProjectionMcp>
  readonly skills: ReadonlyArray<ProjectionSkill>
}

export interface ProjectionExport {
  /** Base64 SPKI Ed25519 public key. The private key never leaves the backend. */
  readonly publicKey: string
  /** Signature covers the exact UTF-8 payload string, without JSON reserialization. */
  readonly manifest: { readonly payload: string; readonly signature: string }
  /** SHA-256 hex of each exact UTF-8 JSON string, authenticated by the manifest. */
  readonly objects: Readonly<Record<string, string>>
  readonly defaultRelayUrl?: string
}

const sanitizePart = (part: Part): Part => part.type === "text"
  ? { type: "text", text: part.text }
  : {
      type: "tool", id: part.id, name: part.name, summary: part.summary, status: part.status,
      ...(part.detail === undefined ? {} : { detail: part.detail }),
      ...(part.output === undefined ? {} : { output: part.output })
    }

/** Explicit fields keep future SDK data and attachment bytes out of the replica. */
export const sanitizeMessage = (message: Message): Message => ({
  id: message.id, role: message.role, text: message.text,
  createdAt: message.createdAt, status: message.status,
  ...(message.provider === undefined ? {} : { provider: message.provider }),
  ...(message.model === undefined ? {} : { model: message.model }),
  ...(message.effort === undefined ? {} : { effort: message.effort }),
  ...(message.durationMs === undefined ? {} : { durationMs: message.durationMs }),
  ...(message.error === undefined ? {} : { error: message.error }),
  ...(message.usage === undefined ? {} : { usage: { input: message.usage.input, cached: message.usage.cached, output: message.usage.output } }),
  ...(message.parts === undefined ? {} : { parts: message.parts.map(sanitizePart) }),
  ...(message.attachments === undefined ? {} : { attachments: message.attachments.map(attachment => ({ id: attachment.id, name: attachment.name, mime: attachment.mime, size: attachment.size })) }),
  ...(message.issues === undefined ? {} : { issues: message.issues.map(issue => ({ number: issue.number, title: issue.title, url: issue.url })) })
})

export const sanitizeThread = (thread: Thread): Thread => ({
  id: thread.id, title: thread.title, provider: thread.provider, model: thread.model,
  cwd: "", mode: thread.mode, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
  ...(thread.automation === undefined ? {} : { automation: thread.automation }),
  ...(thread.effort === undefined ? {} : { effort: thread.effort }),
  ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
  ...(thread.returnedAt === undefined ? {} : { returnedAt: thread.returnedAt }),
  ...(thread.pinnedAt === undefined ? {} : { pinnedAt: thread.pinnedAt }),
  ...(thread.pinnedOrder === undefined ? {} : { pinnedOrder: thread.pinnedOrder }),
  ...(thread.settledAt === undefined ? {} : { settledAt: thread.settledAt }),
  ...(thread.snoozedUntil === undefined ? {} : { snoozedUntil: thread.snoozedUntil }),
  ...(thread.snoozedAt === undefined ? {} : { snoozedAt: thread.snoozedAt }),
  ...(thread.lastSnoozeWakeAt === undefined ? {} : { lastSnoozeWakeAt: thread.lastSnoozeWakeAt }),
  ...(thread.lastVisitedAt === undefined ? {} : { lastVisitedAt: thread.lastVisitedAt }),
  messages: thread.messages.filter(message => message.status !== "streaming").map(sanitizeMessage)
})

export const sanitizeProject = (project: ProjectInfo): ProjectInfo => ({
  id: project.id, name: project.name, createdAt: project.createdAt, path: "", missing: true,
  ...(project.pinnedAt === undefined ? {} : { pinnedAt: project.pinnedAt }),
  ...(project.archivedAt === undefined ? {} : { archivedAt: project.archivedAt })
})

/** Execution instructions remain backend configuration; replicas cannot set them. */
export const sanitizeSettings = (settings: Settings): Settings => ({
  defaultProvider: settings.defaultProvider, defaultModel: settings.defaultModel,
  ...(settings.defaultEffort === undefined ? {} : { defaultEffort: settings.defaultEffort }),
  defaultMode: settings.defaultMode, systemPrompt: "", sendKey: settings.sendKey, theme: settings.theme,
  ...(settings.palette === undefined ? {} : { palette: settings.palette })
})

const cleanUrl = (value: string): URL | undefined => {
  if (!value || /[\s\\?#]/.test(value)) return undefined
  try {
    const url = new URL(value)
    // Reject even empty userinfo, rather than relying on URL normalization.
    const authority = /^[a-z]+:\/\/([^/]+)/i.exec(value)?.[1]
    return authority && !authority.includes("@") && !url.username && !url.password ? url : undefined
  } catch { return undefined }
}

/** A root HTTP endpoint is the only MCP address we can copy without local review. */
export const sanitizeMcp = (mcp: ResourceConfig["mcps"][number]): ProjectionMcp => {
  const url = cleanUrl(mcp.url)
  const safe = url && /^https?:$/.test(url.protocol) && /^https?:\/\/[^/]+\/?$/i.test(mcp.url)
  return safe ? { name: mcp.name, url: url.href, requiresLocalConfiguration: false } : { name: mcp.name, requiresLocalConfiguration: true }
}

export const sanitizeSkill = (skill: ResourceConfig["skills"][number]): ProjectionSkill => {
  const url = cleanUrl(skill.source)
  return { name: skill.name, source: url && /^https?:$/.test(url.protocol) ? url.href : "", revision: skill.revision }
}

/** WSS, or WS to literal loopback only. No userinfo, query or fragment. */
export const sanitizeRelayUrl = (value: string | undefined): string | undefined => {
  if (!value) return undefined
  const url = cleanUrl(value)
  if (!url || !(url.protocol === "wss:" || (url.protocol === "ws:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) return undefined
  return url.href
}
