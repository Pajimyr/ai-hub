import { createRequire } from "node:module"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { expect, it } from "vitest"
const afterPack = createRequire(import.meta.url)("../scripts/package-electron.cjs")

it("selects X11 before packaged Electron starts while preserving explicit flags and Node execution", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-package with spaces-"))
  try {
    const binary = join(directory, "ai-hub")
    writeFileSync(binary, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
    await afterPack({ electronPlatformName: "linux", appOutDir: directory, packager: { appInfo: { productFilename: "ai-hub" } } })
    const run = (args: string[], extra: Record<string, string> = {}) => execFileSync(binary, args, { encoding: "utf8", env: { ...process.env, DISPLAY: ":99", ELECTRON_RUN_AS_NODE: "", ...extra } }).trim().split("\n")
    expect(run(["a path with spaces"])).toEqual(["--ozone-platform=x11", "a path with spaces"])
    expect(run(["--ozone-platform=wayland", "file"])).toEqual(["--ozone-platform=wayland", "file"])
    expect(run(["server.js"], { ELECTRON_RUN_AS_NODE: "1" })).toEqual(["server.js"])
    expect(run(["file"], { DISPLAY: "" })).toEqual(["file"])
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
