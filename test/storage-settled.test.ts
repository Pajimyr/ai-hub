import { spawnSync } from "node:child_process"
import { expect, it } from "vitest"

/**
 * A process whose only pending work is waiting for storage must not exit: the storage thread is
 * unref'd and `Atomics.waitAsync` keeps nothing alive. A restarted server used to quit mid-startup.
 */
it("keeps the process alive while it waits for background writes", () => {
  const script = `
    import { mkdtempSync } from "node:fs"
    import { tmpdir } from "node:os"
    import { join } from "node:path"
    import { flushDatabase, writeDocument } from "./src/server/database.ts"
    const dir = mkdtempSync(join(tmpdir(), "settled-"))
    for (let index = 0; index < 20; index++) writeDocument(dir, "workers.json", JSON.stringify({ jobs: [index] }), { background: true })
    await flushDatabase(dir)
    console.log("settled")
    process.exit(0)
  `
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 })
  expect(result.stderr).not.toContain("unsettled top-level await")
  expect(result.stdout).toContain("settled")
}, 70_000)
