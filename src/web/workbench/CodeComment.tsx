import { useState } from "react"

export interface CommentTarget {
  readonly path: string
  /** First and last line, 1-based. */
  readonly from: number
  readonly to: number
  readonly code: string
  readonly language: string | undefined
}

/** Longer selections are attached as a reference only, not pasted in full. */
const MAX_LINES = 200

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const linesOf = (target: CommentTarget) => `${target.from}${target.to > target.from ? `-${target.to}` : ""}`

/**
 * The name of the attached snippet, shown as the chip in the chat: file and lines, like `App.tsx-L12-14`.
 * Only characters the server keeps in attachment names (letters, digits, `.`, `_`, `-`), and no whitespace,
 * so the reference in the text and the uploaded file keep the same name.
 */
export const commentName = (target: CommentTarget, taken: ReadonlySet<string>) => {
  const file = nameOf(target.path).replace(/[^\p{L}\p{N}._-]/gu, "_").replace(/^\.+/, "").slice(-60) || "kod"
  const base = `${file}-L${linesOf(target)}`
  for (let index = 1; ; index++) {
    const name = index === 1 ? base : `${base}-${index}`
    if (!taken.has(name)) return name
  }
}

/** What the attached snippet holds for the agent: where the code is, and the code itself. */
export const commentFile = (target: CommentTarget) => {
  const where = `${target.path}:${linesOf(target)}`
  const lines = target.to - target.from + 1
  return lines <= MAX_LINES ? `${where}\n\n\`\`\`${target.language ?? ""}\n${target.code}\n\`\`\`\n` : `${where}\n`
}


/**
 * Space+c in the editor: a comment on the line under the caret (or the selected lines).
 * Enter adds it to the chat's composer (a reference to the attached code, then the comment), Ctrl+Enter also sends it, Shift+Enter is a new line, Esc goes back to the editor.
 */
export function CodeComment({ target, onAdd, onClose }: {
  readonly target: CommentTarget
  /** `send`: Ctrl+Enter, send the message right away instead of only adding to it. */
  readonly onAdd: (note: string, send: boolean) => void
  readonly onClose: () => void
}) {
  const [note, setNote] = useState("")
  const lines = target.to > target.from ? `${target.from}–${target.to}` : `${target.from}`
  return (
    <div className="wb-comment" role="dialog" aria-label="Komentář ke kódu">
      <div className="wb-comment-head">
        <span>Komentář</span>
        <code>{nameOf(target.path)}:{lines}</code>
        <kbd>Enter</kbd> přidat <kbd>Ctrl+Enter</kbd> odeslat <kbd>Esc</kbd> zrušit
      </div>
      <textarea
        autoFocus
        rows={3}
        aria-label="Komentář"
        placeholder="Co tu chceš změnit nebo vysvětlit…"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose() }
          else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault()
            event.stopPropagation()
            if (note.trim()) onAdd(note.trim(), event.ctrlKey || event.metaKey)
            else onClose()
          }
        }}
      />
    </div>
  )
}
