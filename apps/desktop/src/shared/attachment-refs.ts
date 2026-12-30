/**
 * Inline references to attached files, written into the message text where the user pasted them.
 *
 * A reference is three no-break spaces, the file name and one more no-break space. The composer uses a
 * monospace font, so the editor paints the thumbnail exactly over the three spaces and the whole reference
 * as a chip without moving any text. The agent never sees the spaces: before the prompt leaves, each
 * reference becomes the file's path. Pasted files are named without whitespace, which ends the name.
 */
export const THUMB = "\u00a0\u00a0\u00a0"
const END = "\u00a0"
const REF = /\u00a0{3}([^\s\u00a0]+)\u00a0/g

export const attachmentRef = (name: string): string => `${THUMB}${name}${END}`

/** The reference that Backspace (`back`) or Delete at the caret would cut into; `undefined` outside of one. */
export const refAt = (text: string, caret: number, back: boolean): { start: number; end: number; name: string } | undefined => {
  for (const match of text.matchAll(REF)) {
    const start = match.index
    const end = start + match[0].length
    if (back ? start < caret && caret <= end : start <= caret && caret < end) return { start, end, name: match[1]! }
  }
  return undefined
}

export type RefSegment = { readonly text: string; readonly ref?: string }

/** Splits text into plain parts and references; `ref` is the referenced file name. */
export const splitRefs = (text: string): ReadonlyArray<RefSegment> => {
  const segments: RefSegment[] = []
  let at = 0
  for (const match of text.matchAll(REF)) {
    if (match.index > at) segments.push({ text: text.slice(at, match.index) })
    segments.push({ text: match[0], ref: match[1]! })
    at = match.index + match[0].length
  }
  if (at < text.length) segments.push({ text: text.slice(at) })
  return segments
}

/** Names of the files referenced in the text. */
export const referencedNames = (text: string): ReadonlySet<string> => new Set([...text.matchAll(REF)].map((match) => match[1]!))

/** Replaces each reference with what `resolve` gives for its file name; unknown ones keep only the name. */
export const resolveRefs = (text: string, resolve: (name: string) => string | undefined): string =>
  text.replace(REF, (_, name: string) => {
    const target = resolve(name)
    return target ? `[${name}: ${target}]` : `[${name}]`
  })

/** The text as a person reads it, for titles and notifications. */
export const plainRefs = (text: string): string => resolveRefs(text, () => undefined)

/** A name for a pasted image that no other attachment or reference of the draft uses. */
export const pastedName = (taken: ReadonlySet<string>, mime: string): string => {
  const extension = mime.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "") || "png"
  for (let index = 1; ; index++) {
    const name = `screenshot-${index}.${extension}`
    if (!taken.has(name)) return name
  }
}
