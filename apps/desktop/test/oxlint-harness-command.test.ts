import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { expect, it } from "vitest"

const exec = promisify(execFile)

it("enforces command payloads with the actual Oxlint plugin across imports and inheritance", async () => {
  const directory = await mkdtemp(join(tmpdir(), "harness-command-lint-"))
  const sources: Record<string, string> = {
    "commands.ts": `
      export interface HarnessCommand<P = void> { run(payload: P): void }
      export interface PromptHarnessCommand<P = string> extends HarnessCommand<P> { kind: "prompt" }
      export interface Other { run(): void }
    `,
    "barrel.ts": `export { PromptHarnessCommand as Prompt } from "./commands.ts"`,
    "star.ts": `export * from "./commands.ts"`,
    "direct.ts": `
      import type { HarnessCommand } from "./commands.ts"
      export class Direct implements HarnessCommand<string> { constructor() {} run(_payload: string) {} }
    `,
    "parameters.ts": `
      import type { HarnessCommand } from "./commands.ts"
      export class Parameters implements HarnessCommand { constructor(private dependency: string) {} run() { console.log(this.dependency) } }
    `,
    "optional.ts": `
      import type { HarnessCommand } from "./commands.ts"
      export class Optional implements HarnessCommand { constructor(_dependency?: string) {} run() {} }
    `,
    "alias.ts": `
      import type { HarnessCommand as Cmd } from "./commands.ts"
      export class Alias implements Cmd { constructor() {} run() {} }
    `,
    "derived.ts": `
      import type { Prompt } from "./barrel.ts"
      interface Indirect extends Prompt<string> {}
      export class Derived implements Indirect { kind = "prompt" as const; constructor() {} run(_payload: string) {} }
    `,
    "namespace.ts": `
      import type * as Commands from "./commands.ts"
      export class Namespace implements Commands.HarnessCommand { constructor() {} run() {} }
    `,
    "expression.ts": `
      import type { HarnessCommand } from "./star.ts"
      type Alias = HarnessCommand<string> & { kind: string }
      export const Expression = class implements Alias { kind = "prompt"; constructor() {} run(_payload: string) {} }
    `,
    "base.ts": `
      import type { HarnessCommand } from "./commands.ts"
      export class Base implements HarnessCommand { run() {} }
    `,
    "subclass.ts": `
      import { Base } from "./base.ts"
      export class Subclass extends Base { constructor() { super() } }
    `,
    "allowed.ts": `
      import type { HarnessCommand, Other } from "./commands.ts"
      export class Payload implements HarnessCommand<{ dependency: string }> { run(payload: { dependency: string }) { console.log(payload.dependency) } }
      export class Service { constructor(_dependency: string) {} }
      export class Unrelated implements Other { constructor() {} run() {} }
    `,
    "cycle-a.ts": `export interface A extends B {} import type { B } from "./cycle-b.ts"`,
    "cycle-b.ts": `export interface B extends A {} import type { A } from "./cycle-a.ts"`,
    "cycle.ts": `import type { A } from "./cycle-a.ts"; export class Cycle implements A { constructor() {} }`
  }
  try {
    await Promise.all(Object.entries(sources).map(([name, text]) => writeFile(join(directory, name), text)))
    const config = join(directory, "config.json")
    await writeFile(config, JSON.stringify({
      jsPlugins: [resolve("scripts/oxlint/harness-command.mjs")],
      rules: { "harness-command/no-constructor": "error" }
    }))
    const result = await exec(process.execPath, [fileURLToPath(new URL("./bin/oxlint", import.meta.resolve("oxlint/package.json"))), "--config", config, "--format", "json", directory])
      .then(({ stdout }) => ({ code: 0, stdout }), (error: { code: number; stdout: string }) => ({ code: error.code, stdout: error.stdout }))
    expect(result.code).toBe(1)
    const output = JSON.parse(result.stdout) as { diagnostics: Array<{ code: string; filename: string; message: string; severity: string }> }
    const violations = output.diagnostics.filter((entry) => entry.code === "harness-command(no-constructor)")
    expect(violations.map((entry) => basename(entry.filename)).toSorted()).toEqual([
      "alias.ts", "derived.ts", "direct.ts", "expression.ts", "namespace.ts", "optional.ts", "parameters.ts", "subclass.ts"
    ])
    expect(violations.every((entry) => entry.severity === "error" && entry.message.includes("run(payload)"))).toBe(true)
  } finally { await rm(directory, { recursive: true, force: true }) }
})
