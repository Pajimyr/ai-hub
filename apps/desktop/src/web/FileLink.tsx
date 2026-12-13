import { createContext, useContext, useState, type ReactNode } from "react"

/** Directory of the thread, against which mentioned files are resolved. */
export const FileRoot = createContext<string | undefined>(undefined)

/** A mentioned file: always highlighted, clickable in the desktop app. */
export function FileLink({ path, children }: { readonly path: string; readonly children: ReactNode }) {
  const cwd = useContext(FileRoot)
  const [error, setError] = useState("")
  const files = typeof window === "undefined" ? undefined : window.aiHubDesktop?.files
  if (!files || !cwd) return <code className="file">{children}</code>
  return (
    <button
      type="button"
      className={`file-link${error ? " failed" : ""}`}
      title={error || `Otevřít ${path}`}
      onClick={() => void files.open(cwd, path).then(setError, () => setError("Soubor se nepodařilo otevřít"))}
    >
      <code className="file">{children}</code>
      {error && <span role="status"> {error}</span>}
    </button>
  )
}
