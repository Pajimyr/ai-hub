import { describe, expect, it } from "vitest"
import { formatCommand, outputBlocks } from "../src/web/toolContent.ts"

describe("tool content", () => {
  it("breaks chained commands but not quoted or nested ones", () => {
    expect(formatCommand(`cd a && echo "x && y"; (b; c) || d`)).toBe(`cd a &&\necho "x && y";\n(b; c) ||\nd`)
    expect(formatCommand("for f in *; do echo $f; done")).toBe("for f in *; do echo $f;\ndone")
  })

  it("turns echoed separators into labelled sections", () => {
    const blocks = outputBlocks({ type: "tool", id: "1", name: "Bash", summary: "", status: "done", output: " M a\n--- prs ---\n[]\n" })
    expect(blocks).toEqual([{ code: " M a" }, { label: "prs", code: "[]", language: "json" }])
  })

  it("takes line numbers off a file listing", () => {
    const [block] = outputBlocks({ type: "tool", id: "1", name: "Read", summary: "/a.ts", status: "done", output: "1\tconst a = 1\n2\t" })
    expect(block).toEqual({ code: "const a = 1\n", language: "typescript", numbers: ["1", "2"] })
  })

  it("colours printed files by the command or the section name", () => {
    const blocks = outputBlocks({ type: "tool", id: "1", name: "Bash", summary: "", status: "done", detail: 'cat src/a.ts && echo "--- main.cjs ---" && cat electron/main.cjs', output: "const a = 1\n--- main.cjs ---\nlet server" })
    expect(blocks.map((block) => block.language)).toEqual(["typescript", "javascript"])
  })
})
