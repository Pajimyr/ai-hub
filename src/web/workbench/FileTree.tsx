import { useEffect, useRef, useState, type ReactNode } from "react"
import type { WorkbenchEntry, WorkbenchGitFile, WorkbenchGitStatus } from "../../shared/workbench.ts"
import { Icon } from "../Icon.tsx"
import { openFile, workbenchRequest } from "./store.ts"

/** The Git list follows the working tree while it is shown. */
const GIT_REFRESH = 3000

export type TreeMode = "files" | "git"

const nameOf = (path: string) => path.split("/").at(-1) || path
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/"
const relativeTo = (root: string, path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

interface Props {
  readonly threadId: string
  /** The folder the tree starts in. */
  readonly root: string
  /** The thread's own folder; relative requests resolve against it. */
  readonly base: string
  readonly active: string | undefined
  readonly mode: TreeMode
  readonly onMode: (mode: TreeMode) => void
  readonly onRoot: (root: string) => void
}

export function FileTree({ threadId, root, base, active, mode, onMode, onRoot }: Props) {
  const outside = active !== undefined && !active.startsWith(`${root}/`)
  return (
    <nav className="wb-tree" aria-label="Strom souborů">
      <div className="wb-tree-head">
        <div className="side-switch" role="tablist" aria-label="Režim stromu">
          <button type="button" role="tab" aria-selected={mode === "files"} onClick={() => onMode("files")}>
            Soubory
          </button>
          <button type="button" role="tab" aria-selected={mode === "git"} onClick={() => onMode("git")}>
            Git
          </button>
        </div>
      </div>
      <div className="wb-tree-root" title={root}>
        <Icon name="folder" size="x" />
        <span>{nameOf(root)}</span>
        {root !== base && (
          <button type="button" className="lnk" title={`Zpět na složku threadu (${base})`} onClick={() => onRoot(base)}>
            thread
          </button>
        )}
      </div>
      {outside && <ProjectOf threadId={threadId} path={active} onRoot={onRoot} />}
      {mode === "files" ? (
        <FilesMode key={root} threadId={threadId} root={root} active={active} />
      ) : (
        <GitMode key={root} threadId={threadId} root={root} active={active} />
      )}
    </nav>
  )
}

/** Offers the project (git repository, else folder) of a file opened outside the tree. */
function ProjectOf({ threadId, path, onRoot }: { threadId: string; path: string; onRoot: (root: string) => void }) {
  const folder = parentOf(path)
  const [top, setTop] = useState<{ folder: string; top: string }>()
  useEffect(() => {
    let live = true
    void workbenchRequest(threadId, { op: "git-status", root: folder })
      .then((status) => {
        if (live) setTop({ folder, top: status.top ?? folder })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [threadId, folder])
  const target = top?.folder === folder ? top.top : folder
  return (
    <button type="button" className="wb-tree-project" title={target} onClick={() => onRoot(target)}>
      <Icon name="folder" size="x" />
      Otevřít projekt {nameOf(target)}
    </button>
  )
}

type Listing = { readonly entries: ReadonlyArray<WorkbenchEntry>; readonly truncated: boolean } | { readonly error: string } | "loading"

function FilesMode({ threadId, root, active }: { threadId: string; root: string; active: string | undefined }) {
  const [listings, setListings] = useState<ReadonlyMap<string, Listing>>(new Map())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([root]))

  const load = (path: string) => {
    setListings((current) => new Map(current).set(path, current.get(path) ?? "loading"))
    void workbenchRequest(threadId, { op: "list", root, path }).then(
      (result) => setListings((current) => new Map(current).set(path, { entries: result.entries, truncated: result.truncated })),
      (error: unknown) => setListings((current) => new Map(current).set(path, { error: errorText(error) }))
    )
  }

  // Folders on the way to a newly opened file unfold, so it is visible in the tree.
  const [revealed, setRevealed] = useState<string>()
  if (active !== revealed) {
    setRevealed(active)
    const missing = active?.startsWith(`${root}/`) ? ancestors(root, active).filter((path) => !expanded.has(path)) : []
    if (missing.length > 0) setExpanded(new Set([...expanded, ...missing]))
  }

  const pending = [...expanded].filter((path) => !listings.has(path)).join("\n")
  useEffect(() => {
    for (const path of pending.split("\n").filter(Boolean)) load(path)
    // `load` only uses the props this effect already depends on.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, threadId, root])

  const toggle = (path: string) => {
    const next = new Set(expanded)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setExpanded(next)
  }

  const refresh = () => {
    for (const path of expanded) load(path)
  }

  const rows = (path: string, depth: number): ReactNode => {
    const listing = listings.get(path)
    if (!listing || listing === "loading") return <p className="wb-tree-note" style={{ paddingLeft: 12 + depth * 12 }}>Načítám…</p>
    if ("error" in listing) return <p className="wb-tree-note error" style={{ paddingLeft: 12 + depth * 12 }}>{listing.error}</p>
    if (listing.entries.length === 0) return <p className="wb-tree-note" style={{ paddingLeft: 12 + depth * 12 }}>Prázdná složka</p>
    return (
      <>
        {listing.entries.map((entry) => {
          const open = expanded.has(entry.path)
          return (
            <div key={entry.path} role="none">
              <button
                type="button"
                role="treeitem"
                className="wb-tree-row"
                aria-expanded={entry.type === "dir" ? open : undefined}
                aria-selected={entry.path === active}
                title={entry.path}
                style={{ paddingLeft: 8 + depth * 12 }}
                onClick={() => (entry.type === "dir" ? toggle(entry.path) : void openFile(threadId, root, entry.path))}
              >
                {entry.type === "dir" ? <Icon name={open ? "chev-d" : "chev-r"} size="x" /> : <span className="wb-tree-gap" />}
                <Icon name={entry.type === "dir" ? "folder" : "file"} size="x" className={entry.type === "dir" ? "wb-tree-dir" : undefined} />
                <span>{entry.name}</span>
              </button>
              {entry.type === "dir" && open && rows(entry.path, depth + 1)}
            </div>
          )
        })}
        {listing.truncated && <p className="wb-tree-note">… a další (zkráceno)</p>}
      </>
    )
  }

  return (
    <>
      <div className="wb-tree-tools">
        <span>Projekt</span>
        <button type="button" className="icon-btn" aria-label="Obnovit strom" title="Obnovit" onClick={refresh}>
          <Icon name="refresh" size="x" />
        </button>
      </div>
      <div className="wb-tree-list" role="tree">
        {rows(root, 0)}
      </div>
    </>
  )
}

const ancestors = (root: string, path: string) => {
  const parts = relativeTo(root, path).split("/").slice(0, -1)
  return parts.map((_, index) => `${root}/${parts.slice(0, index + 1).join("/")}`)
}

const LETTERS: Record<string, string> = { M: "změněno", A: "přidáno", D: "smazáno", R: "přejmenováno", C: "zkopírováno", U: "konflikt", "?": "nesledováno", T: "změna typu" }

function GitMode({ threadId, root, active }: { threadId: string; root: string; active: string | undefined }) {
  const [status, setStatus] = useState<WorkbenchGitStatus | { error: string }>()
  const reload = useRef<() => void>(() => {})

  useEffect(() => {
    let live = true
    const read = () =>
      workbenchRequest(threadId, { op: "git-status", root }).then(
        (result) => {
          if (live) setStatus(result)
        },
        (error: unknown) => {
          if (live) setStatus({ error: errorText(error) })
        }
      )
    reload.current = () => void read()
    void read()
    const timer = setInterval(() => void read(), GIT_REFRESH)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [threadId, root])

  const tools = (
    <div className="wb-tree-tools">
      <span>
        {status && "top" in status && status.branch ? (
          <>
            <Icon name="git-branch" size="x" /> {status.branch}
          </>
        ) : (
          "Git"
        )}
      </span>
      <button type="button" className="icon-btn" aria-label="Obnovit git" title="Obnovit" onClick={() => reload.current()}>
        <Icon name="refresh" size="x" />
      </button>
    </div>
  )
  if (!status) return <>{tools}<p className="wb-tree-note">Načítám…</p></>
  if ("error" in status) return <>{tools}<p className="wb-tree-note error">{status.error}</p></>
  if (!status.top) return <>{tools}<p className="wb-tree-note">Složka není v git repozitáři.</p></>
  const top = status.top
  const staged = status.files.filter((file) => file.staged !== " " && file.staged !== "?")
  const changes = status.files.filter((file) => file.unstaged !== " ")

  const section = (title: string, files: readonly WorkbenchGitFile[], side: "staged" | "unstaged") => (
    <section className="wb-git-section" aria-label={title}>
      <h4>
        {title} <span>{files.length}</span>
      </h4>
      {files.length === 0 && <p className="wb-tree-note">{side === "staged" ? "Nic není připraveno ke commitu." : "Žádné změny."}</p>}
      {files.map((file) => {
        const letter = side === "staged" ? file.staged : file.unstaged
        const deleted = letter === "D"
        const name = relativeTo(top, file.path)
        const folder = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : ""
        return (
          <button
            key={`${side}:${file.path}`}
            type="button"
            className="wb-tree-row wb-git-row"
            aria-selected={file.path === active}
            disabled={deleted}
            title={`${relativeTo(top, file.path)}${file.from ? ` (z ${relativeTo(top, file.from)})` : ""} · ${LETTERS[letter] ?? letter}${deleted ? "" : " · otevřít s hunky"}`}
            onClick={() => void openFile(threadId, root, file.path, side === "staged" ? "HEAD" : "index")}
          >
            <Icon name="file" size="x" />
            <span className="wb-git-name">{nameOf(file.path)}</span>
            {folder && <span className="wb-git-dir">{folder}</span>}
            <span className={`wb-git-letter l-${letter === "?" ? "u" : letter.toLowerCase()}`} aria-label={LETTERS[letter]}>
              {letter === "?" ? "U" : letter}
            </span>
          </button>
        )
      })}
    </section>
  )

  return (
    <>
      {tools}
      <div className="wb-tree-list">
        {section("Staged", staged, "staged")}
        {section("Změny", changes, "unstaged")}
        {status.truncated && <p className="wb-tree-note">… a další (zkráceno)</p>}
      </div>
    </>
  )
}
