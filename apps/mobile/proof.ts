import { installPolyfills } from "@evolu/common-mobile/polyfills"
installPolyfills()
import * as E from "@evolu/common-mobile"
import { DatabaseSync } from "node:sqlite"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"
import { openMobileReplica } from "./src/evolu-runtime.ts"
import { lockManager } from "./src/locks.ts"
import { openStorage } from "../desktop/src/server/evolu/storage.ts"
import { readReplicaView } from "./src/replica-view.ts"
import { parseRelay } from "./src/identity.ts"
import { testRelay } from "../desktop/test/fixtures/relay.ts"

// Stock SQLite, no Evolu extension and no SQLCipher. Same queries as Expo driver.
const driver: E.CreateSqliteDriver = (_name, options) => () => {
  assert.equal(options?.mode, "memory")
  const db = new DatabaseSync(":memory:")
  let closed = false
  const close = () => { if (!closed) { closed = true; db.close() } }
  return E.ok({
    exec: q => {
      const s = db.prepare(q.sql)
      return s.columns().length ? { rows: s.all(...q.parameters) as E.SqliteRow[], changes: 0 }
        : { rows: [], changes: Number(s.run(...q.parameters).changes) }
    },
    iterate: (q, onRow) => { for (const row of db.prepare(q.sql).iterate(...q.parameters)) if (!onRow(row as E.SqliteRow)) break },
    export: () => { throw new Error("No export in proof") },
    deleteDatabase: close, [Symbol.dispose]: close
  })
}
const root = mkdtempSync(join(tmpdir(), "ai-hub-mobile-proof-"))
const relay = await testRelay(join(root, "relay"))
const secret = E.createOwnerSecret({ randomBytes: E.createRandomBytes() })
const mnemonic = E.ownerSecretToMnemonic(secret)
const directory = join(root, "desktop")
mkdirSync(join(directory, "identity-parent"), { recursive: true })
writeFileSync(join(directory, "identity"), secret, { mode: 0o600 })
assert.equal(parseRelay(" wss://relay.example.com "), "wss://relay.example.com/")
for (const input of ["http://relay.example.com", "ws://relay.example.com", "wss://user:pass@relay.example.com", "wss://relay.example.com/?ownerId=foreign", "wss://relay.example.com/#fragment"]) assert.throws(() => parseRelay(input))
let desktop: Awaited<ReturnType<typeof openStorage>> | undefined
let mobile: Awaited<ReturnType<typeof openMobileReplica>> | undefined
try {
  desktop = await openStorage(directory)
  await desktop.setRelays([relay.url])
  await desktop.write("local", "workspaces.json", JSON.stringify({ accounts: [{ id: E.createAppOwner(secret).id, name: "Synthetic", firstName: "Test", lastName: "Account", nickname: "Synthetic" }], workspaces: ["local", "team"].map(id => ({ id, name: `Synthetic ${id}`, kind: id === "local" ? "local" : "server", members: { [E.createAppOwner(secret).id]: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "full" }, pipelines: [] })), actors: {} }))
  await desktop.write("local", "data.json", JSON.stringify({ projects: [], threads: [{ id: "synthetic-thread", title: "Relay proof", messages: [{ id: "synthetic-message", role: "user", text: "Encrypted conversation" }] }], settings: { theme: "dark", sendKey: "enter", systemPrompt: "private settings" } }))
  await desktop.write("workspaces/team", "data.json", JSON.stringify({ projects: [], threads: [{ id: "team-thread", title: "Shared conversation", messages: [{ id: "team-message", role: "user", text: "Shared encrypted conversation" }] }], settings: { theme: "dark", sendKey: "enter", systemPrompt: "team private settings" } }))
  const invitation = await desktop.exportInvitation("team", "Synthetic team")
  mobile = await openMobileReplica(mnemonic, [relay.url], driver, lockManager)
  const wait = async (label: string, predicate: () => Promise<boolean>) => {
    const deadline = Date.now() + 20000
    while (!await predicate()) { if (mobile?.error()) throw new Error(JSON.stringify(mobile.error())); if (Date.now() > deadline) throw new Error(`Timed out: ${label}`); await new Promise(resolve => setTimeout(resolve, 100)) }
    console.log(`PASS ${label}`)
  }
  await wait("desktop → legacy mobile workspace, profile, shared owner and conversation", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation")
      && (await mobile!.rows("workspace")).length > 0 && (await mobile!.rows("user")).length > 0
  })
  await wait("shared workspace and derived settings shards", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Shared encrypted conversation") && (await mobile!.rows("settings")).length === 2
  })
  const view = await readReplicaView(mobile)
  assert.equal(view.profile?.nickname, "Synthetic")
  assert.equal(view.workspaces.length, 2)
  assert.equal(view.messages.find(row => row.threadId === "team-thread")?.scope, "workspaces/team")
  assert(!JSON.stringify(view).includes("private settings"))
  await desktop.close(); desktop = undefined
  await mobile.close(); mobile = undefined
  mobile = await openMobileReplica(mnemonic, [relay.url], driver, lockManager)
  await wait("fresh device restores conversation with desktop storage stopped (no Electron)", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation")
  })
  await mobile.close(); mobile = undefined
  const recipientSecret = E.createOwnerSecret({ randomBytes: E.createRandomBytes() })
  const recipientDirectory = join(root, "recipient")
  mkdirSync(recipientDirectory, { recursive: true })
  writeFileSync(join(recipientDirectory, "identity"), recipientSecret, { mode: 0o600 })
  desktop = await openStorage(recipientDirectory)
  await desktop.setRelays([relay.url])
  await desktop.importInvitation(invitation, E.createAppOwner(recipientSecret).id, "Recipient")
  mobile = await openMobileReplica(E.ownerSecretToMnemonic(recipientSecret), [relay.url], driver, lockManager)
  await wait("invited account restores only the authorized shared workspace", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Shared encrypted conversation")
  })
  assert(!(await mobile.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation"))
  console.log("PASS personal conversation remains isolated from invited account")

} finally {
  await mobile?.close()
  await desktop?.close()
  await relay.close()
  rmSync(root, { recursive: true, force: true })
}
