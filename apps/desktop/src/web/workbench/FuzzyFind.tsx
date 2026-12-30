import { useEffect, useState } from "react"
import { FileIcon } from "./FileTree.tsx"
import { workbenchRequest } from "./store.ts"

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/**
 * Space+f in the editor: type to fuzzy-find a file in the project, arrows or Ctrl+J/K to pick,
 * Enter opens it, Esc goes back to the editor.
 */
export function FuzzyFind({ threadId, root, onOpen, onClose }: {
  readonly threadId: string
  readonly root: string
  readonly onOpen: (path: string) => void
  readonly onClose: () => void
}) {
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<{ query: string; files: ReadonlyArray<string>; error?: string }>()
  const [picked, setPicked] = useState(0)

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      workbenchRequest(threadId, { op: "files", root, query, limit: 60 }).then(
        (result) => { if (live) { setFound({ query, files: result.files }); setPicked(0) } },
        (error: unknown) => { if (live) setFound({ query, files: [], error: error instanceof Error ? error.message : String(error) }) }
      )
    }, query ? 90 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [threadId, root, query])

  const files = found?.files ?? []

  return (
    <div className="wb-fuzzy" role="dialog" aria-label="Najít soubor">
      <input
        autoFocus
        aria-label="Najít soubor"
        placeholder="Najít soubor…"
        value={query}
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
        onBlur={onClose}
        onKeyDown={(event) => {
          const down = event.key === "ArrowDown" || (event.ctrlKey && (event.key === "j" || event.key === "n"))
          const up = event.key === "ArrowUp" || (event.ctrlKey && (event.key === "k" || event.key === "p"))
          if (down || up) {
            event.preventDefault()
            if (files.length) setPicked((at) => (at + (down ? 1 : -1) + files.length) % files.length)
          } else if (event.key === "Enter") {
            event.preventDefault()
            const file = files[picked]
            if (file) onOpen(file)
          } else if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}
      />
      <ul role="listbox" aria-label="Soubory">
        {found?.error && <li className="wb-fuzzy-note error">{found.error}</li>}
        {found && !found.error && files.length === 0 && <li className="wb-fuzzy-note">Nic nenalezeno</li>}
        {files.map((file, at) => (
          <li
            key={file}
            role="option"
            aria-selected={at === picked}
            ref={at === picked ? (node) => node?.scrollIntoView?.({ block: "nearest" }) : undefined}
            onMouseDown={(event) => { event.preventDefault(); onOpen(file) }}
            onMouseEnter={() => setPicked(at)}
          >
            <FileIcon name={nameOf(file)} />
            <span className="wb-fuzzy-name">{nameOf(file)}</span>
            <span className="wb-fuzzy-dir">{file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
