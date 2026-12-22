import type { Approval, ProjectInfo, HarnessRuntimeInfo, Settings, Thread } from "../shared/schema.ts"
import { lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { api } from "./api.ts"
import { DesktopUpdateSettings } from "./DesktopUpdates.tsx"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { Icon } from "./Icon.tsx"
import { WorkspaceSettings } from "./WorkspaceSettings.tsx"
import { WorkspaceContext } from "./workspace-context.ts"
import { canManage } from "../shared/workspaces.ts"
import type { WorkspacePage } from "./workspace/shared.tsx"
import { anchorOf } from "./Popover.tsx"

import { ProfileSettings } from "./evolu/ProfileSettings.tsx"

const RelaySettings = lazy(() => import("./evolu/RelaySettings.tsx").then(module => ({ default: module.RelaySettings })))

type Page = "relays" | "profile" | "general" | "appearance" | "projects" | WorkspacePage
type Entry = { id: Page; title: string; words: string }

/** Settings of this device, whatever workspace is open. */
const pages: ReadonlyArray<Entry> = [
  { id: "relays", title: "Evolu relays", words: "relay synchronizace websocket server offline" },
  { id: "profile", title: "Profil", words: "jméno příjmení nickname účet odhlásit mnemonic" },
  { id: "general", title: "Obecné", words: "odeslání instrukce prompt enter psaní" },
  { id: "appearance", title: "Vzhled", words: "motiv tmavý světlý systém paleta" },
  { id: "workers", title: "Workery", words: "zařízení připojení adresáře kapacita provideři lokální vzdálený" }
]

/** Settings of the open workspace, in the groups the navigation shows. */
const workspaceGroups: ReadonlyArray<{ title: string; items: ReadonlyArray<Entry> }> = [
  {
    title: "Správa",
    items: [
      { id: "workspace", title: "Přehled", words: "workspace organizace název smazat" },
      { id: "members", title: "Členové", words: "účty pozvánky vlastnictví role" },
      { id: "projects", title: "Projekty", words: "projekt adresář složka archiv připnout odstranit" }
    ]
  },
  {
    title: "Agenti",
    items: [
      { id: "permissions", title: "Oprávnění", words: "režim strop výchozí plný přístup ptát se úpravy" },
      { id: "mcps", title: "MCP servery", words: "nástroje připojení URL" },
      { id: "skills", title: "Skills", words: "katalog repozitáře kopie instalace aktualizace" }
    ]
  },
  {
    title: "Provoz",
    items: [
      { id: "assignments", title: "Přiřazení workerů", words: "worker přiřadit odebrat schválení zařízení" },
      { id: "automation", title: "Automatizace", words: "webhook pipelines kroky běhy historie obnova schválení" }
    ]
  }
]

interface Props {
  readonly settings: Settings
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly threads: ReadonlyArray<Thread>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly initial?: Page
  readonly onSave: (settings: Settings) => void
  readonly onClose: () => void
  readonly onError: (cause: unknown) => void
}

const Row = ({ title, hint, children, column }: { title: string; hint?: string; children?: ReactNode; column?: boolean }) => (
  <div className={`srow${column ? " col" : ""}`}>
    <div className="txt">
      <div className="t">{title}</div>
      {hint && <div className="d">{hint}</div>}
    </div>
    {children}
  </div>
)

function General({ settings, onSave }: Pick<Props, "settings" | "onSave">) {
  const [prompt, setPrompt] = useState(settings.systemPrompt)
  const latest = useRef({ settings, onSave })
  useEffect(() => {
    latest.current = { settings, onSave }
  })

  // Typing saves after a short pause, so every keystroke is not a request.
  useEffect(() => {
    if (prompt === latest.current.settings.systemPrompt) return
    const timer = setTimeout(() => latest.current.onSave({ ...latest.current.settings, systemPrompt: prompt }), 500)
    return () => {
      clearTimeout(timer)
      // Closing the dialog within the pause must not lose the text.
      if (prompt !== latest.current.settings.systemPrompt) {
        latest.current.onSave({ ...latest.current.settings, systemPrompt: prompt })
      }
    }
  }, [prompt])

  return (
    <>
      <div className="s-sec">
        <h3>Psaní</h3>
        <div className="s-card">
          <Row title="Odeslání zprávy" hint="Druhá možnost vloží nový řádek">
            <div className="seg">
              <button type="button" aria-pressed={settings.sendKey === "enter"} onClick={() => onSave({ ...settings, sendKey: "enter" })}>
                Enter
              </button>
              <button type="button" aria-pressed={settings.sendKey === "mod-enter"} onClick={() => onSave({ ...settings, sendKey: "mod-enter" })}>
                Ctrl + Enter
              </button>
            </div>
          </Row>
          <Row column title="Vlastní instrukce" hint="Přidají se k systémovému promptu CLI. Platí pro všechny thready.">
            <div className="instr">
              <div className="entry">
                <span className="glyph" aria-hidden="true">&gt;</span>
                <textarea
                  rows={3}
                  aria-label="Vlastní instrukce"
                  placeholder="Např. odpovídej česky a stručně"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => {
                    // The text is saved after a pause anyway; the shortcut saves it right away.
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault()
                      if (prompt !== latest.current.settings.systemPrompt) latest.current.onSave({ ...latest.current.settings, systemPrompt: prompt })
                    }
                  }}
                />
              </div>
              <div className="foot">
                <kbd aria-hidden="true">⌘ ↵</kbd>
                <span>uložit</span>
                <span className="count" aria-live="off">{prompt.length} znaků</span>
              </div>
            </div>
          </Row>
        </div>
        <div className="s-foot">
          <Icon name="check" size="s" />
          Změny se ukládají hned
        </div>
      </div>
      <DesktopUpdateSettings />
    </>
  )
}

function Mini({ kind }: { readonly kind: "l" | "d" | "sys" }) {
  const body = (
    <>
      <div className="msb"><i /><i /><i /></div>
      <div className="mmn"><i className="u" /><i style={{ width: "70%" }} /><i className="c" /></div>
    </>
  )
  return <div className={`mini ${kind}`}>{body}</div>
}

function Appearance({ settings, onSave }: Pick<Props, "settings" | "onSave">) {
  const themes = [
    { id: "system", label: "Systém", mini: "sys" },
    { id: "dark", label: "Tmavý", mini: "d" },
    { id: "light", label: "Světlý", mini: "l" }
  ] as const
  return (
    <div className="s-sec">
      <h3>Motiv</h3>
      <p className="s-description">Systém se řídí nastavením zařízení.</p>
      <div className="s-card">
        <div className="themes">
          {themes.map((t) => (
            <button key={t.id} type="button" className="theme" aria-pressed={settings.theme === t.id} onClick={() => onSave({ ...settings, theme: t.id })}>
              <Mini kind={t.mini} />
              <span className="lbl">
                {t.label}
                <span className="ck">{settings.theme === t.id && <Icon name="check" size="s" />}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="s-sec palette-section">
        <h3>Tmavá paleta</h3>
        <div className="palettes" role="group" aria-label="Tmavá paleta">
          {([['A', 'Carbon'], ['B', 'Obsidian'], ['C', 'Ink'], ['D', 'Ember'], ['E', 'Moss'], ['F', 'Graphite']] as const).map(([id, name]) => (
            <button type="button" className="palette" key={id} data-swatch={id} aria-pressed={(settings.palette ?? 'A') === id} onClick={() => onSave({ ...settings, palette: id })}>
              <span className="palette-preview"><i /><i /><i /></span><span>{name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="s-foot">
        <Icon name="check" size="s" />
        Změny se ukládají hned
      </div>
    </div>
  )
}

const threadWord = (n: number) => (n === 1 ? "thread" : n >= 2 && n <= 4 ? "thready" : "threadů")

function Projects({ projects, threads, onError }: Pick<Props, "projects" | "threads" | "onError">) {
  const [selected, setSelected] = useState<string | undefined>(projects[0]?.id)
  const [folder, setFolder] = useState<"add" | "find">()
  const [removing, setRemoving] = useState(false)
  const project = projects.find((p) => p.id === selected) ?? projects[0]
  const [name, setName] = useState(project?.name ?? "")
  const [shownId, setShownId] = useState(project?.id)
  if (project?.id !== shownId) {
    setShownId(project?.id)
    setName(project?.name ?? "")
  }

  const groups = [
    { title: "Připnuté", list: projects.filter((p) => p.pinnedAt !== undefined && p.archivedAt === undefined) },
    { title: "Projekty", list: projects.filter((p) => p.pinnedAt === undefined && p.archivedAt === undefined) },
    { title: "Archivované", list: projects.filter((p) => p.archivedAt !== undefined) }
  ].map((g) => ({ ...g, list: g.list.toSorted((a, b) => a.name.localeCompare(b.name, "cs")) }))

  const count = project ? threads.filter((t) => t.projectId === project.id && t.messages.length > 0).length : 0
  const update = (patch: Parameters<typeof api.updateProject>[1]) => {
    if (project) api.updateProject(project.id, patch).catch(onError)
  }

  const threadsOf = (id: string) => threads.filter((t) => t.projectId === id && t.messages.length > 0).length
  const shownGroups = groups.filter((g) => g.list.length > 0)

  return (
    <div className="p-split">
      <div className="p-list">
        {shownGroups.map((g) => (
          <div key={g.title}>
            {shownGroups.length > 1 && <div className="gl">{g.title}</div>}
            {g.list.map((p) => {
              const n = threadsOf(p.id)
              return (
                <button key={p.id} type="button" className={`li${p.archivedAt === undefined ? "" : " arch"}`} aria-current={p.id === project?.id ? "true" : undefined} onClick={() => setSelected(p.id)}>
                  <span className="nm">{p.name}</span>
                  <span className="sub">{p.missing ? "chybí adresář" : `${n} ${threadWord(n)}`}</span>
                </button>
              )
            })}
          </div>
        ))}
        <div className="add">
          <button type="button" onClick={() => setFolder("add")}>
            <Icon name="plus" size="s" />
            Přidat projekt
          </button>
        </div>
      </div>
      <div className="p-detail">
        {!project ? (
          <div className="p-empty">
            Zatím žádný projekt. Projekt je pojmenovaný odkaz na adresář, ve kterém agent pracuje.
            <div>
              <button type="button" className="btn pri" onClick={() => setFolder("add")}>
                <Icon name="plus" size="s" />
                Přidat projekt
              </button>
            </div>
          </div>
        ) : (
          <div className="s-in">
            <div className="p-hero">
              <h1>{project.name}</h1>
              <div className="pa">{project.path}</div>
            </div>
            <div className="s-sec">
              <div className="s-card">
                <Row title="Název" hint="Zobrazuje se u threadů a v sidebaru.">
                  <label className="p-name">
                    <input
                      className="tx"
                      aria-label="Název projektu"
                      maxLength={40}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      onBlur={() => {
                        const next = name.trim()
                        if (next && next !== project.name) update({ name: next })
                        else setName(project.name)
                      }}
                      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                    />
                    <small aria-hidden="true">{name.length}/40</small>
                  </label>
                </Row>
                <Row title="Připnout" hint="Projekt zůstane nahoře v seznamu.">
                  <button type="button" className="toggle" role="switch" aria-label="Připnout projekt" aria-checked={project.pinnedAt !== undefined} onClick={() => update({ pinned: project.pinnedAt === undefined })} />
                </Row>
                <Row title="Archivovat" hint="Zmizí z výběru projektů. Thready a soubory zůstanou.">
                  <button type="button" className="toggle" role="switch" aria-label="Archivovat projekt" aria-checked={project.archivedAt !== undefined} onClick={() => update({ archived: project.archivedAt === undefined })} />
                </Row>
                <Row
                  title="Adresář"
                  hint={project.missing ? "Adresář na disku už není. Čtení konverzací funguje, odesílání je zablokované." : "Složka na přiřazeném workeru, ve které agent pracuje."}
                >
                  <button
                    type="button"
                    className="btn"
                    disabled={!project.missing}
                    title={project.missing ? undefined : "Adresář jde změnit, jen když na disku chybí."}
                    onClick={() => setFolder("find")}
                  >
                    <Icon name="folder" size="s" />
                    Změnit
                  </button>
                </Row>
              </div>
            </div>
            <div className="p-danger">
              <div className="txt">
                <div className="t">Odstranit projekt</div>
                <div className="d">Smaže projekt a jeho {count} {threadWord(count)}. Složka na disku zůstane.</div>
              </div>
              <button type="button" className="btn danger" onClick={() => setRemoving(true)}>
                <Icon name="trash" size="s" />
                Odebrat
              </button>
            </div>
          </div>
        )}
      </div>
      {folder && (
        <FolderDialog
          title={folder === "add" ? "Přidat projekt" : "Najít adresář"}
          choose={folder === "add" ? "Vybrat tento adresář" : "Použít tento adresář"}
          onClose={() => setFolder(undefined)}
          onChoose={(path) => {
            setFolder(undefined)
            if (folder === "add") {
              api.createProject(path).then((created) => setSelected(created.id), onError)
            } else {
              update({ path })
            }
          }}
        />
      )}
      {removing && project && (
        <ConfirmDialog
          title={`Odstranit projekt „${project.name}“?`}
          message={`Smaže se záznam projektu a ${count} threadů. Soubory na disku zůstanou. Nejde to vrátit.`}
          confirm="Odstranit"
          danger
          onConfirm={() => {
            setSelected(undefined)
            api.removeProject(project.id).catch(onError)
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  )
}

export function SettingsModal({ settings, projects, threads, initial, onSave, onClose, onError }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [page, setPage] = useState<Page>(initial ?? "general")
  const [query, setQuery] = useState("")
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState<{ run: () => void }>()
  const ui = useContext(WorkspaceContext)
  const manager = canManage(ui?.workspace?.members[ui.view.account.id])
  // Workers live on this device, but are managed through the open workspace.
  // Without workspaces (plain local mode) projects stay with the application.
  const appPages = ui
    ? pages.filter((item) => item.id !== "workers" || ui.workspace)
    : [...pages.filter((item) => item.id !== "workers"), ...workspaceGroups.flatMap((group) => group.items).filter((item) => item.id === "projects")]
  const groups = ui
    ? workspaceGroups.map((group) => ({
        ...group,
        items: group.items.filter((item) => item.id === "projects" || (ui.workspace && (!["mcps", "skills"].includes(item.id) || manager)))
      }))
    : []
  const workspaceEntries = groups.flatMap((group) => group.items)
  const available = [...appPages, ...workspaceEntries]
  const request = (task: () => void) => {
    if (dirty) setPending({ run: task })
    else task()
  }
  const navigate = (next: Page) => {
    if (next !== page)
      request(() => {
        setDirty(false)
        setPage(next)
      })
  }
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", prevent)
    return () => window.removeEventListener("beforeunload", prevent)
  }, [dirty])

  // A modal <dialog> handles focus trapping and Esc by itself.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  const matches = (item: Entry) => `${item.title} ${item.words}`.toLowerCase().includes(query.trim().toLowerCase())
  const shownApp = appPages.filter(matches)
  const shownGroups = groups.map((group) => ({ ...group, items: group.items.filter(matches) })).filter((group) => group.items.length > 0)
  const current = available.find((p) => p.id === page) ?? pages[0]
  const workspaceName = ui?.workspace?.name ?? "Workspace"
  const item = (p: Entry) => (
    <button
      key={p.id}
      type="button"
      className="item"
      aria-label={p.title}
      aria-current={p.id === page ? "page" : undefined}
      onClick={() => navigate(p.id)}
    >
      {p.title}
      {appPages.includes(p) && <kbd aria-hidden="true">{appPages.indexOf(p) + 1}</kbd>}
    </button>
  )
  const plain = page === "relays" || page === "profile" || page === "general" || page === "appearance" || page === "permissions"

  return (
    <dialog
      ref={dialog}
      className="settings"
      aria-label="Nastavení"
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onCancel={(event) => {
        if (event.target === event.currentTarget && dirty) {
          event.preventDefault()
          request(() => dialog.current?.close())
        }
      }}
      onKeyDown={(event) => {
        // "/" jumps to the search, unless something is being typed.
        const typing = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(event.target.tagName)
        if (!typing && (event.target as HTMLElement).closest(".s-nav") && /^[1-9]$/.test(event.key)) {
          const target = appPages[Number(event.key) - 1]
          if (target) {
            event.preventDefault()
            navigate(target.id)
          }
        }
        if (event.key === "/" && !typing) {
          event.preventDefault()
          search.current?.focus()
        }
      }}
    >
      <nav className="s-nav" aria-label="Nastavení">
        <label className="search">
          <Icon name="search" size="s" />
          <input
            ref={search}
            type="search"
            aria-label="Hledat v Nastavení"
            placeholder="Hledat"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              const first = available.find((p) =>
                `${p.title} ${p.words}`.toLowerCase().includes(event.target.value.trim().toLowerCase())
              )
              if (first && !dirty) setPage(first.id)
            }}
          />
        </label>
        {shownApp.length > 0 && (
          <div className="s-nav-group">
            <div className="s-nav-label">Aplikace</div>
            {shownApp.map(item)}
          </div>
        )}
        {shownGroups.length > 0 && (
          <div className="s-nav-group s-nav-workspace">
            {ui?.onSwitchWorkspace ? (
              <button type="button" className="s-nav-label s-workspace-switch" aria-label="Přepnout workspace v nastavení" onClick={event => { const anchor = anchorOf(event.currentTarget); request(() => ui.onSwitchWorkspace?.(anchor)) }}>
                <i />{workspaceName}<Icon name="chev-d" size="x" />
              </button>
            ) : <div className="s-nav-label">{workspaceName}</div>}
            {shownGroups.map((group) => (
              <div className="s-nav-sub" role="group" aria-label={group.title} key={group.title}>
                <div className="s-nav-sublabel" aria-hidden="true">{group.title}</div>
                {group.items.map(item)}
              </div>
            ))}
          </div>
        )}
        {shownApp.length === 0 && shownGroups.length === 0 && <p className="empty">Nic nenalezeno.</p>}
      </nav>
      <div className="s-content">
        <div className="s-head">
          <div className="crumb">
            <span>Nastavení</span>
            <span className="sep">/</span>
            <span>{current?.title}</span>
          </div>
          <kbd>Esc</kbd>
          <button
            type="button"
            className="icon-btn"
            aria-label="Zavřít"
            title="Zavřít (Esc)"
            onClick={() => request(() => dialog.current?.close())}
          >
            <Icon name="x" />
          </button>
        </div>
        <div className={`s-page${plain ? "" : " split"}`}>
          {page === "relays" ? (
            <Suspense fallback={<p>Načítám relays…</p>}><RelaySettings /></Suspense>
          ) : page === "profile" ? (
            <ProfileSettings />
          ) : page === "projects" ? (
            <Projects projects={projects} threads={threads} onError={onError} />
          ) : page === "general" ? (
            <div className="s-in"><General settings={settings} onSave={onSave} /></div>
          ) : page === "appearance" ? (
            <div className="s-in"><Appearance settings={settings} onSave={onSave} /></div>
          ) : (
            <WorkspaceSettings page={page} settings={settings} onSave={onSave} onNavigate={navigate} onClose={onClose} onDirtyChange={setDirty} />
          )}
        </div>
      </div>
      {pending && (
        <ConfirmDialog
          title="Zahodit rozpracované změny?"
          message="Neuložené změny nebo zobrazený přístupový údaj po zavření ztratíš."
          confirm="Zahodit a pokračovat"
          onConfirm={() => {
            setDirty(false)
            pending.run()
          }}
          onClose={() => setPending(undefined)}
        />
      )}
    </dialog>
  )
}
