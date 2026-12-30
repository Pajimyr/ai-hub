import { createContext, useContext, useState, type ReactNode } from "react"

/** Directory of the thread, against which mentioned files are resolved. */
export const FileRoot = createContext<string | undefined>(undefined)
/** Opens a mentioned file in the thread's editor panel; absent outside a thread. */
export const FileOpener = createContext<((path: string) => void) | undefined>(undefined)

/** A mentioned file: always highlighted; a click opens it in the editor, Ctrl+click in the system's one. */
export function FileLink({ path, children }: { readonly path: string; readonly children: ReactNode }) {
  const cwd = useContext(FileRoot)
  const open = useContext(FileOpener)
  const [error, setError] = useState("")
  const files = typeof window === "undefined" ? undefined : window.aiHubDesktop?.files
  const external = files && cwd ? () => void files.open(cwd, path).then(setError, () => setError("Soubor se nepodařilo otevřít")) : undefined
  if (!open && !external) return <code className="file">{children}</code>
  return (
    <button
      type="button"
      className={`file-link${error ? " failed" : ""}`}
      title={error || (open ? `Otevřít ${path} v editoru${external ? " (Ctrl+klik: v systémovém editoru)" : ""}` : `Otevřít ${path}`)}
      onClick={(event) => {
        setError("")
        if (open && !(external && (event.ctrlKey || event.metaKey))) open(path)
        else external?.()
      }}
    >
      <code className="file">{children}</code>
      {error && <span role="status"> {error}</span>}
    </button>
  )
}
