import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { attachmentFiles } from "../src/server/attachments.ts"
import { databaseLocation, readDocument } from "../src/server/database.ts"
import { readToken } from "../src/server/token.ts"
import { Disk } from "../src/server/workspaces/disk.ts"

const dirs: string[] = []
const directory = () => { const dir = mkdtempSync(join(tmpdir(), "hub-db-test-")); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

it("imports legacy state and token, persists restarts and shares one database across isolated workspaces", () => {
  const dir = directory(), other = join(dir, "workspaces", "second")
  mkdirSync(other, { recursive: true })
  writeFileSync(join(dir, "workers.json"), '{"jobs":[1]}')
  writeFileSync(join(dir, "token"), "existing-login\n")
  const disk = new Disk(join(dir, "workers.json"), () => ({ jobs: [] as number[] }))
  disk.value.jobs.push(2); disk.save()
  expect(new Disk(join(dir, "workers.json"), () => ({})).value).toEqual({ jobs: [1, 2] })
  expect(readToken(dir)).toBe("existing-login")
  expect(readToken(dir)).toBe("existing-login")
  expect(existsSync(join(dir, "workers.json"))).toBe(false)
  expect(existsSync(join(dir, "token"))).toBe(false)
  const second = new Disk(join(other, "workers.json"), () => ({ jobs: [3] }))
  expect(second.value.jobs).toEqual([3])
  expect(databaseLocation(other).file).toBe(databaseLocation(dir).file)
  expect(JSON.parse(readDocument(other, "workers.json")!)).toEqual({ jobs: [3] })
  expect(statSync(databaseLocation(dir).file).mode & 0o777).toBe(0o600)
})

it("preserves invalid legacy state instead of silently replacing it", () => {
  const dir = directory(), file = join(dir, "workers.json")
  writeFileSync(file, "broken")
  expect(() => new Disk(file, () => ({}))).toThrow()
  expect(readFileSync(file, "utf8")).toBe("broken")
  expect(readDocument(dir, "workers.json")).toBeUndefined()
})

it("migrates binary attachments, survives reopening and deletes the database content with its thread", async () => {
  const dir = directory(), thread = randomUUID(), id = randomUUID()
  const legacy = join(dir, "attachments", thread, id)
  mkdirSync(legacy, { recursive: true })
  const bytes = Buffer.from([0, 255, 17, 128])
  writeFileSync(join(legacy, "binary.dat"), bytes)
  await attachmentFiles(dir).ready
  expect(existsSync(join(dir, "attachments"))).toBe(false)
  const files = attachmentFiles(dir)
  expect(readFileSync((await files.find(thread, id))!.path)).toEqual(bytes)
  const saved = await files.save(thread, "new.dat", bytes)
  expect(readFileSync((await attachmentFiles(dir).find(thread, saved.id))!.path)).toEqual(bytes)
  expect(await attachmentFiles(join(dir, "workspaces", "other")).find(thread, id)).toBeUndefined()
  await files.removeThread(thread)
  expect(await files.find(thread, id)).toBeUndefined()
  expect(await files.find(thread, saved.id)).toBeUndefined()
})
