import { DesktopWorkspaces } from "./desktop-workspaces.ts"
import { closeDatabase, initializeDatabase, readDocument, writeDocument } from "./database.ts"
import { relayUrls } from "../shared/evolu/relays.ts"
import { storageRequest } from "./evolu/client.ts"
import { readToken } from "./token.ts"
import { createAppOwner, Mnemonic, mnemonicToOwnerSecret, NonEmptyTrimmedString100 } from "@evolu/common"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const field = (value: unknown) => NonEmptyTrimmedString100.fromUnknown(typeof value === "string" ? value.trim() : value)

/** No account or domain database exists until the user explicitly opens an identity. */
export async function createDesktopApplication(directory: string) {
  const workspaces = new DesktopWorkspaces(directory)
  let active: { ownerId: string; profile: { firstName: string; lastName: string; nickname: string } } | undefined
  let mobileOwnerId: string | undefined
  let opening = Promise.resolve()
  return {
    async handle(request: Request, mobile = false) {
      const url = new URL(request.url)
      if (!mobile && url.pathname === "/api/identity/close" && request.method === "POST") {
        await opening
        await workspaces.close()
        active = undefined
        return Response.json({ closed: true })
      }
      if (!mobile && url.pathname === "/api/identity/open" && request.method === "POST") {
        const result = opening.then(async () => {
          const input = await request.json() as { mnemonic?: unknown; relays?: unknown; profile?: { firstName?: unknown; lastName?: unknown; nickname?: unknown } }
          const mnemonic = Mnemonic.fromUnknown(input.mnemonic)
          if (!mnemonic.ok) return Response.json({ error: "Neplatná identita" }, { status: 400 })
          const secret = mnemonicToOwnerSecret(mnemonic.value), owner = createAppOwner(secret)
          const accountDirectory = join(directory, "accounts", owner.id)
          const keyFile = join(accountDirectory, "evolu", "identity")
          let relays: string[] | undefined
          try { if (input.relays !== undefined) relays = relayUrls(input.relays) }
          catch { return Response.json({ error: "Neplatná adresa relaye." }, { status: 400 }) }
          let profile = input.profile
          if (!profile) {
            // Start the authoritative database and its transports before looking
            // for a profile. A new device has no local rows yet.
            mkdirSync(join(accountDirectory, "evolu"), { recursive: true, mode: 0o700 })
            if (!existsSync(keyFile)) writeFileSync(keyFile, secret, { flag: "wx", mode: 0o600 })
            await initializeDatabase(accountDirectory)
            if (relays) storageRequest({ action: "setRelays", directory: accountDirectory, urls: relays })
            const deadline = Date.now() + 20_000
            do {
              const previous = readDocument(accountDirectory, "workspaces.json")
              profile = previous ? JSON.parse(previous).accounts?.find((account: { id: string }) => account.id === owner.id) : undefined
              if (profile) break
              await new Promise(resolve => setTimeout(resolve, 100))
            } while (Date.now() < deadline)
            if (!profile) {
              await closeDatabase(accountDirectory)
              return Response.json({ error: "Profil se zatím nepodařilo načíst z relaye. Ověř připojení a adresu relaye a zkus obnovu znovu." }, { status: 503 })
            }
          }
          const firstName = field(profile.firstName), lastName = field(profile.lastName), nickname = field(profile.nickname)
          if (!firstName.ok || !lastName.ok || !nickname.ok) return Response.json({ error: "Neplatný profil" }, { status: 400 })
          const opened = { opened: true, profile: { firstName: firstName.value, lastName: lastName.value, nickname: nickname.value } }
          if (active?.ownerId === owner.id) {
            if (relays) storageRequest({ action: "setRelays", directory: accountDirectory, urls: relays })
            return Response.json(opened)
          }
          await workspaces.close()
          active = undefined
          mkdirSync(join(accountDirectory, "evolu"), { recursive: true, mode: 0o700 })
          if (!existsSync(keyFile)) writeFileSync(keyFile, secret, { flag: "wx", mode: 0o600 })
          await initializeDatabase(accountDirectory)
          if (relays && input.profile) storageRequest({ action: "setRelays", directory: accountDirectory, urls: relays })
          const token = readToken(accountDirectory)
          const saved = readDocument(accountDirectory, "workspaces.json")
          if (saved === undefined) writeDocument(accountDirectory, "workspaces.json", JSON.stringify({
            accounts: [{ id: owner.id, name: nickname.value, firstName: firstName.value, lastName: lastName.value, nickname: nickname.value, token }],
            workspaces: [{ id: "local", name: "Lokální workspace", kind: "local", members: { [owner.id]: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "full" }, pipelines: [] }],
            actors: {}, workerAssignmentsMigrated: true
          }))
          await workspaces.open(owner.id)
          active = { ownerId: owner.id, profile: opened.profile }
          return Response.json(opened)
        })
        opening = result.then(() => undefined, () => undefined)
        return result
      }
      await opening
      if (!active) return Response.json({ error: "Nejdřív se zaregistruj nebo obnov účet." }, { status: 401 })
      if (mobile) {
        mobileOwnerId ??= active.ownerId
        if (active.ownerId !== mobileOwnerId) return Response.json({ error: "Účet na počítači se změnil. Znovu spusť mobilní přístup." }, { status: 403 })
        if (url.pathname === "/api/mobile/profile" && request.method === "GET") return Response.json(active.profile)
      }
      if (url.pathname === "/api/relays") {
        const accountDirectory = join(directory, "accounts", active.ownerId)
        try {
          if (request.method === "GET") return Response.json(storageRequest({ action: "getRelays", directory: accountDirectory }))
          if (request.method === "PUT") {
            const input = await request.json() as { urls?: unknown }
            return Response.json(storageRequest({ action: "setRelays", directory: accountDirectory, urls: input.urls }))
          }
          return new Response(null, { status: 405 })
        } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Nastavení relayů se nepodařilo uložit." }, { status: 400 }) }
      }
      return workspaces.handle(active.ownerId, request)
    },
    async dispose() { await opening; await workspaces.close() }
  }
}
