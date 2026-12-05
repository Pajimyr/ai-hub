import { useEffect, useState } from "react"
import type { ResourceConfig } from "../../shared/workspaces.ts"
import { workspaceAction } from "../workspace-api.ts"
import { Empty, errorText, Heading, Item, Split, useWorkspaceControls } from "./shared.tsx"

type Skill = ResourceConfig["skills"][number]
function SkillContent({ skill }: { skill: Skill }) {
  const [file, setFile] = useState("SKILL.md")
  const encoded = skill.files?.[file]
  let content = skill.content
  if (file !== "SKILL.md" && encoded) {
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
      )
    } catch {
      content = "Binární soubor. Náhled není k dispozici."
    }
  }
  return (
    <>
      <label>
        Soubor
        <select value={file} onChange={(event) => setFile(event.target.value)}>
          <option>SKILL.md</option>
          {Object.keys(skill.files ?? {})
            .filter((path) => path !== "SKILL.md")
            .map((path) => (
              <option key={path}>{path}</option>
            ))}
        </select>
      </label>
      <pre className="ws-instructions">{content}</pre>
      {!!skill.executables?.length && <p>Spustitelné soubory: {skill.executables.join(", ")}</p>}
    </>
  )
}
function SkillFacts({ skill }: { skill: Skill }) {
  const { workspace } = useWorkspaceControls()
  return (
    <dl className="ws-facts">
      <dt>Workspace</dt>
      <dd>{workspace.name}</dd>
      <dt>Zdroj</dt>
      <dd>{skill.source}</dd>
      <dt>Revize</dt>
      <dd>
        <code>{skill.revision}</code>
      </dd>
    </dl>
  )
}
function InstalledSkill({ skill }: { skill: Skill }) {
  const { workspace, view, resources, action, confirm } = useWorkspaceControls()
  const [candidate, setCandidate] = useState<Skill>()
  const [checked, setChecked] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState("")
  const [target, setTarget] = useState("")
  const check = async () => {
    setChecking(true)
    setError("")
    setCandidate(undefined)
    setChecked(false)
    try {
      const catalog = await workspaceAction<readonly Skill[]>("catalog", { source: skill.source })
      const next = catalog.find((item) => item.name === skill.name)
      if (!next) throw new Error("Skill už v tomto katalogu není.")
      setCandidate(next)
      setChecked(true)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setChecking(false)
    }
  }
  return (
    <>
      <Heading title={skill.name} hint="Samostatná kopie v tomto workspace" />
      <div className="ws-fields ws-scroll">
        <SkillFacts skill={skill} />
        <SkillContent key={skill.revision} skill={skill} />
        <hr />
        <h3>Aktualizace</h3>
        <p>Aktualizaci nejprve porovnáš. Nainstalovaná kopie se změní až po potvrzení.</p>
        {!workspace.resources.sources.includes(skill.source) ? (
          <p>Pro kontrolu aktualizace nejprve přidej zdrojový repozitář mezi katalogy.</p>
        ) : (
          <button className="btn" disabled={checking} onClick={() => void check()}>
            {checking ? "Kontroluji…" : "Zkontrolovat aktualizaci"}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {checked && candidate?.revision === skill.revision && (
          <p role="status">Kopie odpovídá aktuální revizi katalogu.</p>
        )}
        {candidate && candidate.revision !== skill.revision && (
          <div className="ws-update">
            <p>
              Revize {skill.revision.slice(0, 8)} → {candidate.revision.slice(0, 8)}
            </p>
            <h4>Nainstalovaná verze</h4>
            <pre>{skill.content}</pre>
            <h4>Nová verze</h4>
            <SkillContent key={candidate.revision} skill={candidate} />
            <button
              className="btn pri"
              onClick={() =>
                confirm(
                  "Aktualizovat skill?",
                  `${skill.name} v ${workspace.name} bude nahrazen zobrazenou revizí. Nahradí se i přiložené soubory.`,
                  "Potvrdit aktualizaci",
                  async () => {
                    await action("install", {
                      source: candidate.source,
                      revision: candidate.revision,
                      skillName: candidate.name
                    })
                    setCandidate(undefined)
                    setChecked(false)
                  }
                )
              }
            >
              Potvrdit aktualizaci
            </button>
          </div>
        )}
        <hr />
        <h3>Kopírovat do jiného workspace</h3>
        <label>
          Cílový workspace
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Vyber workspace</option>
            {view.workspaces
              .filter(
                (item) => item.id !== workspace.id && ["owner", "admin"].includes(item.members[view.account.id] ?? "")
              )
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
        <button
          className="btn"
          disabled={!target}
          onClick={() => {
            const destination = view.workspaces.find((item) => item.id === target)
            if (destination)
              confirm(
                "Kopírovat skill?",
                `${destination.name} získá samostatnou kopii ${skill.name}.${destination.resources.skills.some((item) => item.name === skill.name) ? " Existující kopie se stejným názvem bude nahrazena." : ""}`,
                "Kopírovat",
                () => action("copy-skill", { id: target, fromWorkspaceId: workspace.id, skillName: skill.name })
              )
          }}
        >
          Kopírovat skill
        </button>
      </div>
      <footer className="ws-footer">
        <button
          className="btn danger"
          onClick={() =>
            confirm(
              "Odebrat nainstalovaný skill?",
              `Kopie ${skill.name} se odebere pouze z ${workspace.name}. Katalog i ostatní workspaces zůstanou beze změny.`,
              "Odebrat kopii",
              () => resources({ skills: workspace.resources.skills.filter((item) => item.name !== skill.name) })
            )
          }
        >
          Odebrat kopii
        </button>
      </footer>
    </>
  )
}
function Catalog({ source, back }: { source: string; back: () => void }) {
  const { workspace, action, run } = useWorkspaceControls()
  const [skills, setSkills] = useState<readonly Skill[]>([])
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [error, setError] = useState("")
  const [selected, setSelected] = useState<string>()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [installed, setInstalled] = useState<Set<string>>(new Set())
  useEffect(() => {
    let active = true
    void workspaceAction<readonly Skill[]>("catalog", { source }).then(
      (items) => {
        if (active) {
          setSkills(items)
          setStatus("ready")
        }
      },
      (cause) => {
        if (active) {
          setError(errorText(cause))
          setStatus("error")
        }
      }
    )
    return () => {
      active = false
    }
  }, [source])
  const present = (name: string) => installed.has(name) || workspace.resources.skills.some((item) => item.name === name)
  const selection = skills.filter((skill) => checked.has(skill.name) && !present(skill.name))
  const skill = skills.find((item) => item.name === selected)
  return (
    <div className="ws-catalog">
      <Split
        detail={!!selected}
        onBack={() => setSelected(undefined)}
        list={
          <>
            <button className="ws-list-head ws-link" onClick={back}>
              ‹ Všechny katalogy
            </button>
            <div className="ws-catalog-source">{source}</div>
            {status === "loading" && <Empty>Načítám skills z repozitáře…</Empty>}
            {status === "error" && (
              <div className="ws-fields">
                <p role="alert">{error}</p>
                <button className="btn" onClick={back}>
                  Zpět na katalogy
                </button>
              </div>
            )}
            {status === "ready" && !skills.length && <Empty>Repozitář neobsahuje žádné skills.</Empty>}
            {skills.map((item) => (
              <div className="ws-skill-row" key={item.name}>
                <input
                  type="checkbox"
                  aria-label={`Vybrat ${item.name} k instalaci`}
                  checked={checked.has(item.name) && !present(item.name)}
                  disabled={present(item.name)}
                  onChange={(event) => {
                    const selectedForInstall = event.target.checked
                    setChecked((previous) => {
                      const next = new Set(previous)
                      if (selectedForInstall) next.add(item.name)
                      else next.delete(item.name)
                      return next
                    })
                  }}
                />
                <Item
                  title={item.name}
                  subtitle={present(item.name) ? "Nainstalováno · aktualizace v kopiích" : item.revision.slice(0, 8)}
                  selected={selected === item.name}
                  onClick={() => setSelected(item.name)}
                />
              </div>
            ))}
            <div className="ws-bulk">
              <p>Cíl: {workspace.name}</p>
              <button
                className="btn pri"
                disabled={!selection.length}
                onClick={() =>
                  void run(async () => {
                    let count = 0
                    for (const item of selection) {
                      try {
                        await action("install", { source, skillName: item.name, revision: item.revision })
                      } catch (cause) {
                        throw new Error(
                          `Nainstalováno ${count} z ${selection.length}. ${item.name}: ${errorText(cause)} Zbývající výběr můžeš zkusit znovu.`,
                          { cause }
                        )
                      }
                      count++
                      setInstalled((previous) => new Set([...previous, item.name]))
                      setChecked((previous) => new Set([...previous].filter((name) => name !== item.name)))
                    }
                  }, `Skills nainstalovány do ${workspace.name}`)
                }
              >
                Instalovat vybrané ({selection.length})
              </button>
            </div>
          </>
        }
      >
        {!skill ? (
          <Empty>Zaškrtni konkrétní skills k instalaci. Kliknutím na název otevřeš náhled.</Empty>
        ) : (
          <>
            <Heading
              title={skill.name}
              hint={present(skill.name) ? "Tento název už má nainstalovanou kopii" : "Náhled před instalací"}
            />
            <div className="ws-fields ws-scroll">
              <SkillFacts skill={skill} />
              <SkillContent key={`${source}:${skill.name}`} skill={skill} />
            </div>
            <footer className="ws-footer">
              <span>
                {present(skill.name)
                  ? "Aktualizaci potvrď v Nainstalovaných."
                  : checked.has(skill.name)
                    ? "Vybráno k instalaci"
                    : "Pro instalaci zaškrtni položku v seznamu."}
              </span>
            </footer>
          </>
        )}
      </Split>
    </div>
  )
}
export function WorkspaceSkills() {
  const { workspace, view, resources, run, confirm, action } = useWorkspaceControls()
  const [tab, setTab] = useState<"installed" | "catalogs">("installed")
  const [selected, setSelected] = useState<string>()
  const [source, setSource] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState("")
  const [copy, setCopy] = useState("")
  const [copying, setCopying] = useState(false)
  const skill = workspace.resources.skills.find((item) => item.name === selected)
  return (
    <div className="ws-skills">
      <nav className="ws-collection" aria-label="Kolekce skills">
        <button aria-pressed={tab === "installed"} onClick={() => setTab("installed")}>
          Nainstalované <small>{workspace.resources.skills.length}</small>
        </button>
        <button aria-pressed={tab === "catalogs"} onClick={() => setTab("catalogs")}>
          Katalogy <small>{workspace.resources.sources.length}</small>
        </button>
      </nav>
      {tab === "installed" ? (
        <Split
          detail={!!selected || copying}
          onBack={() => {
            setSelected(undefined)
            setCopying(false)
          }}
          list={
            <>
              <div className="ws-list-head">Kopie v {workspace.name}</div>
              {workspace.resources.skills.map((item) => (
                <Item
                  key={item.name}
                  title={item.name}
                  subtitle={item.revision.slice(0, 8)}
                  selected={selected === item.name}
                  onClick={() => {
                    setSelected(item.name)
                    setCopying(false)
                  }}
                />
              ))}
              <button className="btn ws-list-add" onClick={() => setTab("catalogs")}>
                + Vybrat z katalogu
              </button>
              <button
                className="btn"
                onClick={() => {
                  setSelected(undefined)
                  setCopying(true)
                }}
              >
                Kopírovat z workspace
              </button>
            </>
          }
        >
          {skill ? (
            <InstalledSkill key={skill.name} skill={skill} />
          ) : copying ? (
            <>
              <Heading title="Kopírovat z workspace" hint={`Samostatná kopie do ${workspace.name}`} />
              <div className="ws-fields">
                <label>
                  Zdrojový skill
                  <select value={copy} onChange={(event) => setCopy(event.target.value)}>
                    <option value="">Vyber skill</option>
                    {view.workspaces
                      .filter((item) => item.id !== workspace.id)
                      .map((item) => (
                        <optgroup key={item.id} label={item.name}>
                          {item.resources.skills.map((entry) => (
                            <option key={entry.name} value={JSON.stringify([item.id, entry.name])}>
                              {entry.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                </label>
                <button
                  className="btn pri"
                  disabled={!copy}
                  onClick={() => {
                    const [fromWorkspaceId, skillName] = JSON.parse(copy) as [string, string]
                    confirm(
                      "Kopírovat skill?",
                      `${workspace.name} získá samostatnou kopii ${skillName}.${workspace.resources.skills.some((item) => item.name === skillName) ? " Existující kopie bude nahrazena." : ""}`,
                      "Kopírovat",
                      () => action("copy-skill", { fromWorkspaceId, skillName })
                    )
                  }}
                >
                  Kopírovat do {workspace.name}
                </button>
              </div>
            </>
          ) : (
            <Empty>Vyber nainstalovaný skill nebo otevři katalogy.</Empty>
          )}
        </Split>
      ) : source ? (
        <Catalog key={source} source={source} back={() => setSource(undefined)} />
      ) : (
        <Split
          detail={adding}
          onBack={() => setAdding(false)}
          list={
            <>
              <div className="ws-list-head">Veřejné repozitáře</div>
              {workspace.resources.sources.map((item) => (
                <div className="ws-repo-row" key={item}>
                  <Item
                    title={item.replace(/^https:\/\/github.com\//, "")}
                    subtitle="Procházet skills →"
                    selected={false}
                    onClick={() => setSource(item)}
                  />
                  <button
                    className="icon-btn"
                    aria-label={`Odebrat katalog ${item}`}
                    onClick={() =>
                      confirm(
                        "Odebrat katalog?",
                        "Repozitář zmizí z katalogů tohoto workspace. Nainstalované kopie skills zůstanou zachované.",
                        "Odebrat katalog",
                        () => resources({ sources: workspace.resources.sources.filter((entry) => entry !== item) })
                      )
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button className="btn ws-list-add" onClick={() => setAdding(true)}>
                + Přidat katalog
              </button>
            </>
          }
        >
          {adding ? (
            <form
              className="ws-editor"
              onSubmit={(event) => {
                event.preventDefault()
                void run(async () => {
                  const repository = url.trim()
                  await resources({ sources: [...new Set([...workspace.resources.sources, repository])] })
                  setUrl("")
                  setAdding(false)
                  setSource(repository)
                })
              }}
            >
              <Heading title="Přidat katalog" hint="Jeden katalog je jeden veřejný GitHub repozitář" />
              <div className="ws-fields ws-scroll">
                <label>
                  URL repozitáře
                  <input
                    type="url"
                    placeholder="https://github.com/owner/repository"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    required
                  />
                </label>
                <p>Potom vybereš konkrétní skills. Přidání katalogu nic neinstaluje.</p>
              </div>
              <footer className="ws-footer">
                <button className="btn pri">Přidat a procházet</button>
              </footer>
            </form>
          ) : (
            <Empty>Vyber repozitář a pak konkrétní skills. Každý workspace má vlastní nainstalované kopie.</Empty>
          )}
        </Split>
      )}
    </div>
  )
}
