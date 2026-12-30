import { expect, it } from "vitest"
import { attachmentRef, pastedName, plainRefs, refAt, referencedNames, splitRefs } from "../src/shared/attachment-refs.ts"
import { withFiles } from "../src/server/harness/util.ts"
import { buildPrompt, titleFrom } from "../src/server/prompt.ts"
import type { Message } from "../src/shared/schema.ts"

const shot = attachmentRef("screenshot-1.png")
const file = (name: string, path: string) => ({ id: name, name, mime: "image/png", size: 1, path })

it("keeps a reference apart from the text around it", () => {
  expect(splitRefs(`viz ${shot} tady`)).toEqual([{ text: "viz " }, { text: shot, ref: "screenshot-1.png" }, { text: " tady" }])
  expect(referencedNames(`${shot} a [obyčejné závorky]`)).toEqual(new Set(["screenshot-1.png"]))
  expect(plainRefs(`viz ${shot}`)).toBe("viz [screenshot-1.png]")
})

it("finds the reference a deletion would cut into", () => {
  const text = `a ${shot} b`
  const end = 2 + shot.length
  expect(refAt(text, end, true)).toEqual({ start: 2, end, name: "screenshot-1.png" })
  expect(refAt(text, 2, true)).toBeUndefined()
  expect(refAt(text, 2, false)).toEqual({ start: 2, end, name: "screenshot-1.png" })
  expect(refAt(text, end, false)).toBeUndefined()
})

it("names pasted images so they never clash within a draft", () => {
  expect(pastedName(new Set(["screenshot-1.png", "screenshot-2.png"]), "image/png")).toBe("screenshot-3.png")
  expect(pastedName(new Set(), "image/jpeg")).toBe("screenshot-1.jpg")
})

it("gives the agent the path where the image was pasted and lists only the other files", () => {
  const prompt = withFiles(`oprav tohle ${shot} prosím`, [file("screenshot-1.png", "/w/a.png"), file("log.txt", "/w/log.txt")])
  expect(prompt).toBe("oprav tohle [screenshot-1.png: /w/a.png] prosím\n\nAttached files (open them to see their content):\n- /w/log.txt")
  expect(withFiles(`jen ${shot}`, [file("screenshot-1.png", "/w/a.png")])).toBe("jen [screenshot-1.png: /w/a.png]")
})

it("resolves references in replayed history and keeps titles readable", () => {
  const history: Message[] = [{ id: "u", role: "user", text: `koukni ${shot}`, status: "done", createdAt: 1, attachments: [{ id: "a", name: "screenshot-1.png", mime: "image/png", size: 1 }] }]
  expect(buildPrompt(history, "dál", (a) => `/files/${a.id}`)).toContain("[user]\nkoukni [screenshot-1.png: /files/a]\n")
  expect(titleFrom(`chyba ${shot}`)).toBe("chyba [screenshot-1.png]")
})
