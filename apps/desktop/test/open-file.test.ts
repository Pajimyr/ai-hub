import { createRequire } from "node:module"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { isFileReference } from "../src/web/files.ts"

const { resolveFile } = createRequire(import.meta.url)("../electron/open-file.cjs")
let cwd: string

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), "open-file-"))
  execFileSync("git", ["init", "-q"], { cwd })
  await mkdir(join(cwd, "src/web"), { recursive: true })
  await writeFile(join(cwd, "src/web/Pickers.tsx"), "")
  await writeFile(join(cwd, "run.desktop"), "")
})
afterAll(() => rm(cwd, { recursive: true, force: true }))

it("finds a file by path, by name and with a line number", async () => {
  const path = join(cwd, "src/web/Pickers.tsx")
  expect(await resolveFile(cwd, "src/web/Pickers.tsx")).toEqual({ path, line: undefined })
  expect(await resolveFile(cwd, "Pickers.tsx:42")).toEqual({ path, line: "42" })
  expect(await resolveFile(cwd, "missing.ts")).toBeUndefined()
})

it("refuses types that could be launched", async () => {
  expect(await resolveFile(cwd, "run.desktop")).toBeUndefined()
})

it("tells file mentions from other inline code", () => {
  for (const text of ["src/web/App.tsx:12", "package.json", "app/[id]/route.ts", "Dockerfile"]) expect(isFileReference(text)).toBe(true)
  for (const text of ["config.server.port", "npm run build", "console.log", "Next.js", "https://a.cz/x.html"]) expect(isFileReference(text)).toBe(false)
})
