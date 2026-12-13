import { expect, it } from "vitest"
import { highlight } from "../src/web/highlight.ts"

const colours = (code: string, language: string) =>
  Object.fromEntries(highlight(code, language)!.flat().map((token) => [token.content.trim(), token.dark?.toUpperCase()]))

it("colours properties and calls behind a dot where the grammar does not", () => {
  expect(colours("self.config.name\nos.path.join(a)", "python")).toMatchObject({ config: "#9CDCFE", name: "#9CDCFE", path: "#9CDCFE", join: "#DCDCAA" })
  expect(colours("user.profile.name", "kotlin")).toMatchObject({ profile: "#9CDCFE", name: "#9CDCFE" })
})

it("keeps the text intact and leaves strings alone", () => {
  const code = 'x = "a.b"  # c.d\nfor i in 0..end: obj.run()'
  const lines = highlight(code, "python")!
  expect(lines.map((line) => line.map((token) => token.content).join("")).join("\n")).toBe(code)
  expect(colours('x = "a.b"', "python")['"a.b"']).toBe("#CE9178")
})

it("leaves unknown languages plain", () => {
  expect(highlight("a.b", "nonsense")).toBeUndefined()
})
