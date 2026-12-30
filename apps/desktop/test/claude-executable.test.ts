import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { findExecutable } from "../src/core/harness/providers/claude/executable.ts"

describe.skipIf(process.platform === "win32")("findExecutable", () => {
  let root: string
  const install = async (dir: string, version: string) => {
    await mkdir(join(root, dir), { recursive: true })
    const file = join(root, dir, "claude")
    await writeFile(file, `#!/bin/sh\necho "${version} (Claude Code)"\n`)
    await chmod(file, 0o755)
    return file
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "claude-bin-"))
    vi.stubEnv("HOME", root)
    vi.stubEnv("PATH", join(root, "system"))
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it("skips an outdated CLI in PATH for a newer one in ~/.local/bin", async () => {
    await install("system", "2.1.31")
    const current = await install(".local/bin", "2.1.357")
    expect(findExecutable("claude")).toBe(current)
  })

  it("keeps the PATH order between supported versions", async () => {
    const first = await install("system", "2.1.326")
    await install(".local/bin", "2.1.357")
    expect(findExecutable("claude")).toBe(first)
  })

  it("names the outdated CLI when there is no supported one", async () => {
    const old = await install("system", "2.1.31")
    expect(() => findExecutable("claude")).toThrow(`${old} (2.1.31)`)
  })

  it("returns undefined without any CLI", () => {
    expect(findExecutable("claude")).toBeUndefined()
  })
})
