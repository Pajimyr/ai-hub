import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createConnection } from "mysql2/promise"
import { Layer } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { databaseConfig, databaseLocation, initializeDatabase, closeDatabase, flushDatabase, readDocument, writeDocument, readAttachment, saveAttachment } from "../src/server/database.ts"
import { readToken } from "../src/server/token.ts"
import { createApplication } from "../src/server/application.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"
import { Disk } from "../src/server/workspaces/disk.ts"

const dirs: string[] = []
const dir = () => { const path = mkdtempSync(join(tmpdir(), "hub-mysql-")); dirs.push(path); return path }
afterEach(async () => {
  for (const path of dirs.splice(0)) { await closeDatabase(path).catch(() => {}); rmSync(path, { recursive: true, force: true }) }
  vi.unstubAllEnvs()
})

it("selects storage by installation and never silently falls back for self-hosted servers or workers", () => {
  expect(databaseConfig("server", {})).toEqual({ mode: "local" })
  expect(databaseConfig("worker", { AI_HUB_INSTALLATION: "local" })).toEqual({ mode: "local" })
  expect(databaseConfig("worker", {})).toEqual({ mode: "local" })
  expect(() => databaseConfig("worker", { AI_HUB_INSTALLATION: "self-hosted" })).toThrow("AI_HUB_MYSQL_URL")
  expect(() => databaseConfig("server", { AI_HUB_INSTALLATION: "self-hosted" })).toThrow("AI_HUB_MYSQL_URL")
  expect(() => databaseConfig("server", { AI_HUB_HOST: "0.0.0.0" })).toThrow("AI_HUB_MYSQL_URL")
  expect(() => databaseConfig("server", { AI_HUB_MYSQL_URL: "sqlite:///data" })).toThrow("mysql:")
  expect(() => databaseConfig("server", { AI_HUB_INSTALLATION: "typo" })).toThrow("AI_HUB_INSTALLATION")
  const env = { AI_HUB_MYSQL_URL: "mysql://localhost/hub", AI_HUB_WORKER_TOKEN: "test-only" }
  expect(databaseConfig("server", env).namespace).toBe("server")
  expect(databaseConfig("worker", env).namespace).not.toBe(databaseConfig("server", env).namespace)
})

const mysqlUrl = process.env.AI_HUB_TEST_MYSQL_URL
it.runIf(mysqlUrl)("imports SQLite to real MySQL atomically, persists server and worker namespaces and binary attachments across restart", async () => {
  const path = dir(), worker = dir(), namespace = `test-${randomUUID()}`
  new Disk(join(path, "workers.json"), () => ({ workers: [], jobs: [{ id: "queued-job" }] })).save()
  writeDocument(path, "token", "preserved-login")
  const thread = randomUUID(), id = randomUUID(), bytes = Buffer.from([0, 255, 128, 9])
  await saveAttachment(path, thread, id, "image.bin", bytes)
  const sqliteFile = databaseLocation(path).file
  expect(existsSync(sqliteFile)).toBe(true)
  vi.stubEnv("AI_HUB_MYSQL_URL", mysqlUrl!)
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  await initializeDatabase(path)
  expect(existsSync(sqliteFile)).toBe(false)
  expect(readToken(path)).toBe("preserved-login")
  expect(JSON.parse(readDocument(path, "workers.json")!).jobs[0].id).toBe("queued-job")
  expect(Buffer.from((await readAttachment(path, thread, id))!.bytes)).toEqual(bytes)
  writeDocument(path, "pipelines.json", '{"runs":[{"id":"delivery-1"}]}')
  await flushDatabase(path)
  // Legacy JSON also commits before its source is removed.
  writeFileSync(join(path, "spool.json"), '{"jobs":[{"id":"legacy"}]}')
  const legacy = new Disk(join(path, "spool.json"), () => ({}))
  expect(legacy.value).toEqual({ jobs: [{ id: "legacy" }] })
  await flushDatabase(path)
  expect(existsSync(join(path, "spool.json"))).toBe(false)
  // Concurrent processes cannot own the same namespace.
  await expect(initializeDatabase(dir())).rejects.toThrow("jiný proces")
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", `${namespace}-worker`)
  await initializeDatabase(worker, "worker")
  new Disk(join(worker, "spool.json"), () => ({ jobs: [{ id: "worker-job" }] })).save()
  await flushDatabase(worker)
  expect(readDocument(worker, "token")).toBeUndefined()
  await closeDatabase(worker)
  await closeDatabase(path)
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  await initializeDatabase(path)
  expect(JSON.parse(readDocument(path, "pipelines.json")!).runs[0].id).toBe("delivery-1")
  expect(Buffer.from((await readAttachment(path, thread, id))!.bytes)).toEqual(bytes)
  expect(existsSync(sqliteFile)).toBe(false)
  await closeDatabase(path)
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", `${namespace}-worker`)
  await initializeDatabase(worker, "worker")
  expect(JSON.parse(readDocument(worker, "spool.json")!).jobs[0].id).toBe("worker-job")
  expect(existsSync(databaseLocation(worker).file)).toBe(false)
  await closeDatabase(worker)
  const connection = await createConnection(mysqlUrl!)
  try {
    await connection.execute("DELETE FROM ai_hub_documents WHERE namespace IN (?,?)", [namespace, `${namespace}-worker`])
    await connection.execute("DELETE FROM ai_hub_attachments WHERE namespace=?", [namespace])
  } finally { await connection.end() }
}, 30_000)

it.runIf(mysqlUrl)("acknowledges HTTP writes only after MySQL commits and restores the server after restart", async () => {
  const path = dir(), namespace = `test-http-${randomUUID()}`
  vi.stubEnv("AI_HUB_MYSQL_URL", mysqlUrl!)
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  await initializeDatabase(path)
  const token = readToken(path)
  let app = createApplication(path, token, Layer.succeed(HarnessRuntime, fixtureRuntime))
  const request = (url: string, method = "GET", body?: unknown) => app.handle(new Request(`http://localhost${url}`, {
    method, headers: { host: "localhost", cookie: `aihub_token=${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  }))
  try {
    await app.ready()
    const response = await request("/api/workspaces", "POST", { name: "MySQL team", kind: "server" })
    expect(response.status).toBe(200)
    const workspace = await response.json() as { id: string }
    const connection = await createConnection(mysqlUrl!)
    try {
      const [rows] = await connection.execute("SELECT value FROM ai_hub_documents WHERE namespace=? AND scope='local' AND name='workspaces.json'", [namespace])
      expect(JSON.stringify(rows)).toContain(workspace.id)
    } finally { await connection.end() }
    await app.dispose()
    await initializeDatabase(path)
    app = createApplication(path, readToken(path), Layer.succeed(HarnessRuntime, fixtureRuntime))
    await app.ready()
    expect(await (await request("/api/workspaces")).text()).toContain("MySQL team")
    expect(existsSync(databaseLocation(path).file)).toBe(false)
  } finally {
    await app.dispose()
    const connection = await createConnection(mysqlUrl!)
    try { await connection.execute("DELETE FROM ai_hub_documents WHERE namespace=?", [namespace]) } finally { await connection.end() }
  }
}, 30_000)

it.runIf(mysqlUrl)("fails closed on MySQL loss and retains an uncommitted legacy source", async () => {
  const path = dir(), namespace = `test-outage-${randomUUID()}`
  vi.stubEnv("AI_HUB_MYSQL_URL", mysqlUrl!)
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  await initializeDatabase(path)
  const connection = await createConnection(mysqlUrl!)
  try {
    const lock = `ai-hub:${createHash("sha256").update(`${new URL(mysqlUrl!).pathname}:${namespace}`).digest("hex").slice(0, 48)}`
    const [rows] = await connection.query("SELECT IS_USED_LOCK(?) AS id", [lock])
    const id = Number((rows as { id: number }[])[0]!.id)
    expect(id).toBeGreaterThan(0)
    await connection.query(`KILL CONNECTION ${id}`)
    writeFileSync(join(path, "spool.json"), '{"jobs":[]}')
    const disk = new Disk(join(path, "spool.json"), () => ({}))
    expect(disk.value).toEqual({ jobs: [] })
    await expect(flushDatabase(path)).rejects.toThrow()
    expect(existsSync(join(path, "spool.json"))).toBe(true)
    expect(existsSync(databaseLocation(path).file)).toBe(false)
  } finally { await connection.end() }
}, 30_000)

it.runIf(mysqlUrl)("rolls back a conflicting SQLite import without removing its source or partially copying records", async () => {
  const target = dir(), source = dir(), namespace = `test-conflict-${randomUUID()}`
  vi.stubEnv("AI_HUB_MYSQL_URL", mysqlUrl!)
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  await initializeDatabase(target)
  writeDocument(target, "conflict", "mysql-original")
  await closeDatabase(target)
  vi.stubEnv("AI_HUB_INSTALLATION", "local")
  writeDocument(source, "first-record", "must-roll-back")
  writeDocument(source, "conflict", "sqlite-original")
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  await expect(initializeDatabase(source)).rejects.toThrow("odlišná data")
  expect(existsSync(databaseLocation(source).file)).toBe(true)
  const connection = await createConnection(mysqlUrl!)
  try {
    const [rows] = await connection.execute("SELECT name, value FROM ai_hub_documents WHERE namespace=?", [namespace])
    expect(rows).toEqual([{ name: "conflict", value: "mysql-original" }])
    await connection.execute("DELETE FROM ai_hub_documents WHERE namespace=?", [namespace])
  } finally { await connection.end() }
}, 30_000)
