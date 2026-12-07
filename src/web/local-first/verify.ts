import type { ProjectionCatalog, ProjectionExport, ProjectionManifest } from "../../shared/local-first.ts"
import type { Thread } from "../../shared/schema.ts"

export interface Binding {
  installationId: string
  workspaceId: string
  accountId: string
  publicKey: string
}
export interface VerifiedHistory {
  manifest: ProjectionManifest
  catalog: ProjectionCatalog
  threads: Readonly<Record<string, Thread>>
}
const encoder = new TextEncoder()
export const sha256 = async (value: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))].map(n => n.toString(16).padStart(2, "0")).join("")
export const bytesFromBase64 = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value), c => c.charCodeAt(0))

export const sameScope = (left: Binding, right: Pick<Binding, "installationId" | "workspaceId" | "accountId">): boolean =>
  left.installationId === right.installationId && left.workspaceId === right.workspaceId && left.accountId === right.accountId

export async function verifyManifest(payload: string, signature: string, binding: Binding): Promise<ProjectionManifest> {
  const key = await crypto.subtle.importKey("spki", bytesFromBase64(binding.publicKey), { name: "Ed25519" }, false, ["verify"])
  if (!await crypto.subtle.verify("Ed25519", key, bytesFromBase64(signature), encoder.encode(payload))) throw new Error("Neplatný podpis historie")
  const manifest: ProjectionManifest = JSON.parse(payload)
  if (manifest.version !== 1 || !sameScope(binding, manifest) || !Number.isSafeInteger(manifest.issuedAt) || manifest.issuedAt < 1 || !manifest.threads || typeof manifest.threads !== "object" || !/^[a-f0-9]{64}$/.test(manifest.catalog)) {
    throw new Error("Historie nepatří tomuto účtu a workspace")
  }
  if (Object.values(manifest.threads).some(digest => typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))) throw new Error("Neplatný seznam historie")
  return manifest
}

export async function verifyObjects(manifest: ProjectionManifest, objects: Readonly<Record<string, string>>): Promise<VerifiedHistory> {
  const read = async (digest: string): Promise<string> => {
    const text = objects[digest]
    if (text === undefined || await sha256(text) !== digest) throw new Error("Historie ještě není celá nebo byla změněna")
    return text
  }
  const catalog: ProjectionCatalog = JSON.parse(await read(manifest.catalog))
  const threads = Object.fromEntries(await Promise.all(Object.entries(manifest.threads).map(async ([id, digest]) => {
    const thread: Thread = JSON.parse(await read(digest))
    if (thread.id !== id || thread.cwd !== "" || thread.session !== undefined || thread.messages.some(message => message.status === "streaming")) throw new Error("Historie obsahuje živý runtime")
    return [id, thread]
  })))
  return { manifest, catalog, threads }
}

export async function verifyExport(data: ProjectionExport, binding?: Binding): Promise<VerifiedHistory> {
  const candidate: ProjectionManifest = JSON.parse(data.manifest.payload)
  const pinned = binding ?? { ...candidate, publicKey: data.publicKey }
  if (data.publicKey !== pinned.publicKey) throw new Error("Podpisový klíč serveru se změnil. Obnovte důvěru až po ověření správce.")
  const manifest = await verifyManifest(data.manifest.payload, data.manifest.signature, pinned)
  return verifyObjects(manifest, data.objects)
}
