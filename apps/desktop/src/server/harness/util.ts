import type { StoredFile } from "./types.ts"
import { referencedNames, resolveRefs } from "../../shared/attachment-refs.ts"

export { isRecord, str, num, killTree } from "../../core/harness/providers/runtime.ts"
export type { JsonRecord } from "../../core/harness/providers/runtime.ts"

const LIMIT = 20_000

export const truncate = (text: string): string =>
  text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… (zkráceno, ${text.length} znaků)` : text

/** Finds a slash command at the start or after whitespace; surrounding text becomes its arguments. */
export const slashCommand = (prompt: string): { name: string; args: string } | undefined => {
  const text = prompt.trim()
  const match = /(?:^|\s)\/([\w:.-]+)(?=\s|$)/.exec(text)
  if (!match?.[1]) return undefined

  const name = match[1]
  const slashAt = match.index + match[0].indexOf("/")
  const before = text.slice(0, slashAt).trim()
  const after = text.slice(slashAt + name.length + 1).trim()
  return { name, args: [before, after].filter(Boolean).join(" ") }
}

/** Tells the agent where the attached files are, so it can open them with its tools. */
export const withFiles = (prompt: string, files: ReadonlyArray<StoredFile>): string => {
  if (files.length === 0) return prompt
  // A file pasted into the text is named where it was pasted; the list covers only the rest.
  const referenced = referencedNames(prompt)
  const text = resolveRefs(prompt, (name) => files.find((f) => f.name === name)?.path)
  const rest = files.filter((f) => !referenced.has(f.name))
  if (rest.length === 0) return text
  const list = rest.map((f) => `- ${f.path}`).join("\n")
  return `${text}\n\nAttached files (open them to see their content):\n${list}`.trim()
}
