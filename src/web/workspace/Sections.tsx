import { useState } from "react"
import type { Workspace } from "../../shared/workspaces.ts"
import { apiUrl, switchWorkspace, workspaceRequest } from "../workspace-api.ts"
import { Empty, Heading, Item, ListAdd, roleLabel, shortTime, Split, stateLabel, useWorkspaceControls } from "./shared.tsx"

export function WorkspaceGeneral() {
  const { workspace, view, owner, manager, action, run, confirm, createRequested } = useWorkspaceControls()
  const [name, setName] = useState(workspace.name)
  // "Nový workspace" in the switcher opens this page with the form below.
  const creating = createRequested
  const [newName, setNewName] = useState("")
  const [kind, setKind] = useState<Workspace["kind"]>("local")
  return (
    <div className="ws-general">
      <Heading
        title={workspace.name}
        hint={
          workspace.kind === "local" ? "Lokální prostředí na tomto počítači" : "Sdílené prostředí se vzdálenými workery"
        }
      />
      <div className="ws-fields">
        <dl className="ws-facts">
          <dt>Prostředí</dt>
          <dd>{workspace.kind === "local" ? "Lokální" : "Serverové"}</dd>
          <dt>Tvoje role</dt>
          <dd>{roleLabel[workspace.members[view.account.id]!]}</dd>
          <dt>ID</dt>
          <dd>
            <code>{workspace.id}</code>
          </dd>
        </dl>
        {manager && (
          <form
            className="ws-name-row"
            onSubmit={(event) => {
              event.preventDefault()
              void run(() => action("rename", { name }))
            }}
          >
            <div className="ws-setting-copy"><label htmlFor="workspace-name">Název workspace</label><p>Zobrazuje se v přepínači workspace.</p></div>
            <input id="workspace-name" value={name} onChange={(event) => setName(event.target.value)} required />
            <button className="btn" disabled={!name.trim() || name === workspace.name}>
              Uložit název
            </button>
          </form>
        )}
        {creating && (
          <form
            className="ws-create"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const created = await workspaceRequest<Workspace>("/api/workspaces", { name: newName, kind })
                switchWorkspace(created.id)
              })
            }}
          >
            <label>
              Název nového workspace
              <input value={newName} onChange={(event) => setNewName(event.target.value)} required />
            </label>
            <label>
              Prostředí
              <select value={kind} onChange={(event) => setKind(event.target.value as Workspace["kind"])}>
                <option value="local">Lokální</option>
                <option value="server">Serverové</option>
              </select>
            </label>
            <button className="btn pri">Vytvořit workspace</button>
          </form>
        )}
        {owner && (
          <>
            <div className="ws-danger-row">
            <div className="ws-setting-copy"><h3>Odstranění workspace</h3>
            <p>Členové ztratí přístup a běžící práce se zastaví. Soubory na disku zůstanou.</p></div>
            <button
              className="btn danger"
              onClick={() =>
                confirm(
                  `Smazat workspace „${workspace.name}“?`,
                  "Workspace přestane být dostupný členům a jeho běžící práce se zastaví. Tuto akci nelze vrátit.",
                  "Smazat workspace",
                  async () => {
                    await action("delete")
                    location.assign("/")
                  }
                )
              }
            >
              Smazat workspace
            </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export function WorkspaceMembers() {
  const { workspace, view, owner, manager, action, run, confirm } = useWorkspaceControls()
  const [chosen, setSelected] = useState<string>()
  // The first member is open by default, so the page never starts empty.
  const selected = chosen ?? Object.keys(workspace.members)[0]
  const [name, setName] = useState("")
  const [token, setToken] = useState("")
  const role = selected ? workspace.members[selected] : undefined
  const account = view.accounts.find((item) => item.id === selected)
  const label = account?.name ?? selected ?? "Členové"
  return (
    <Split
      detail={chosen !== undefined}
      onBack={() => setSelected(undefined)}
      list={
        <>
          <div className="ws-list-head">Členové</div>
          {Object.entries(workspace.members).map(([id, memberRole]) => (
            <Item
              key={id}
              title={view.accounts.find((item) => item.id === id)?.name ?? id}
              subtitle={roleLabel[memberRole]}
              selected={selected === id}
              onClick={() => {
                setSelected(id)
                setToken("")
              }}
            />
          ))}
          <div className="ws-list-actions">
            {manager && workspace.kind === "server" && (
              <ListAdd
                current={selected === "invite"}
                onClick={() => {
                  setSelected("invite")
                  setToken("")
                }}
              >
                Pozvat účet
              </ListAdd>
            )}
            {owner && (
              <ListAdd
                current={selected === "new"}
                onClick={() => {
                  setSelected("new")
                  setToken("")
                }}
              >
                Nový účet
              </ListAdd>
            )}
          </div>
        </>
      }
    >
      {!selected ? (
        <Empty>Vyber člena pro správu přístupu.</Empty>
      ) : (
        <>
          <Heading
            title={selected === "new" ? "Nový účet" : selected === "invite" ? "Pozvat účet" : label}
            hint={role ? roleLabel[role] : "Přístup do workspace"}
          />
          <div className="ws-fields ws-scroll">
            {role && (
              <>
                <dl className="ws-facts ws-facts-card">
                  <dt>ID účtu</dt>
                  <dd>
                    <code>{selected}</code>
                  </dd>
                  <dt>Role</dt>
                  <dd>{roleLabel[role]}</dd>
                </dl>
                {workspace.transferTo === selected && <p role="status">Čeká na přijetí vlastnictví tímto účtem.</p>}
                {workspace.transferTo === selected && selected === view.account.id && (
                  <button
                    className="btn pri"
                    onClick={() => void run(() => action("transfer", { accountId: selected }))}
                  >
                    Přijmout vlastnictví
                  </button>
                )}
                {owner && role !== "owner" && (
                  <div className="ws-member-actions">
                    <button
                      className="btn"
                      onClick={() =>
                        void run(() =>
                          action("member", { accountId: selected, role: role === "admin" ? "member" : "admin" })
                        )
                      }
                    >
                      {role === "admin" ? "Změnit na člena" : "Jmenovat správcem"}
                    </button>
                    <button
                      className="btn"
                      onClick={() =>
                        confirm(
                          "Předat vlastnictví?",
                          `${label} bude moct převzít vlastnictví workspace. Převod musí přijmout.`,
                          "Nabídnout vlastnictví",
                          () => action("transfer", { accountId: selected })
                        )
                      }
                    >
                      Předat vlastnictví
                    </button>
                  </div>
                )}
                {role !== "owner" && (owner || (manager && role === "member") || selected === view.account.id) && (
                  <div className="ws-danger-row">
                  <div className="ws-setting-copy">
                    <h3>{selected === view.account.id ? "Opustit workspace" : "Odebrat člena"}</h3>
                    <p>{label} ztratí přístup do {workspace.name}.</p>
                  </div>
                  <button
                    className="btn danger"
                    onClick={() =>
                      confirm(
                        selected === view.account.id ? "Opustit workspace?" : "Odebrat člena?",
                        `${label} ztratí přístup do ${workspace.name}.`,
                        "Odebrat přístup",
                        async () => {
                          await action("member", { accountId: selected, role: "remove" })
                          if (selected === view.account.id) location.assign("/")
                          setSelected(undefined)
                        }
                      )
                    }
                  >
                    {selected === view.account.id ? "Opustit" : "Odebrat přístup"}
                  </button>
                  </div>
                )}
              </>
            )}
            {selected === "invite" && (
              <>
                <p>Vyber konkrétní existující účet. Pozvánku přijme ve svém nastavení.</p>
                {view.accounts
                  .filter((item) => !workspace.members[item.id])
                  .map((item) => (
                    <div className="ws-line" key={item.id}>
                      <span>{item.name}</span>
                      <button
                        className="btn"
                        disabled={workspace.invitations.includes(item.id)}
                        onClick={() => void run(() => action("invite", { accountId: item.id }))}
                      >
                        {workspace.invitations.includes(item.id) ? "Pozvánka odeslána" : "Pozvat"}
                      </button>
                    </div>
                  ))}
              </>
            )}
            {selected === "new" && (
              <>
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run(async () => {
                      const result = await action<{ token: string }>("account", { name })
                      setToken(`${location.origin}/api/login?token=${encodeURIComponent(result.token)}`)
                      setName("")
                    }, "Účet vytvořen. Ulož si jeho přihlašovací odkaz.")
                  }}
                >
                  <label>
                    Jméno účtu
                    <input value={name} onChange={(event) => setName(event.target.value)} required />
                  </label>
                  <button className="btn pri">Vytvořit účet</button>
                </form>
                <p>Účet pak pozvi do workspace. Přihlašovací odkaz se zobrazí jen nyní.</p>
                {token && (
                  <label>
                    Přihlašovací odkaz
                    <textarea readOnly value={token} onFocus={(event) => event.target.select()} />
                    <button className="btn" onClick={() => setToken("")}>
                      Skrýt odkaz
                    </button>
                  </label>
                )}
              </>
            )}
          </div>
        </>
      )}
    </Split>
  )
}

function McpEditor({ index, done }: { index: number; done: () => void }) {
  const { workspace, resources, run, confirm } = useWorkspaceControls()
  const current = workspace.resources.mcps[index]
  const [name, setName] = useState(current?.name ?? "")
  const [url, setUrl] = useState(current?.url ?? "")
  return (
    <form
      className="ws-editor ws-mcp"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          const mcps = [...workspace.resources.mcps]
          if (current) mcps[index] = { name, url }
          else mcps.push({ name, url })
          await resources({ mcps })
          done()
        })
      }}
    >
      <Heading title={current?.name ?? "Nový MCP server"} hint="Vzdálený server pro tento workspace" />
      <div className="ws-fields ws-scroll">
        <label>
          Název
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label>
          URL
          <input
            className="mono"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            required
            placeholder="https://…"
          />
        </label>
      </div>
      <footer className="ws-footer">
        <button className="btn pri">Uložit server</button>
        {current && (
          <button
            type="button"
            className="btn danger"
            onClick={() =>
              confirm(
                "Odebrat MCP server?",
                `Server ${current.name} přestane být dostupný v tomto workspace.`,
                "Odebrat",
                async () => {
                  await resources({ mcps: workspace.resources.mcps.filter((_, position) => position !== index) })
                  done()
                }
              )
            }
          >
            Odebrat server
          </button>
        )}
      </footer>
    </form>
  )
}
export function WorkspaceMcps() {
  const { workspace } = useWorkspaceControls()
  const [chosen, setSelected] = useState<number>()
  const selected = chosen ?? (workspace.resources.mcps.length ? 0 : undefined)
  return (
    <Split
      detail={chosen !== undefined}
      onBack={() => setSelected(undefined)}
      list={
        <>
          <div className="ws-list-head">MCP servery</div>
          {workspace.resources.mcps.map((mcp, index) => (
            <Item
              key={index}
              title={mcp.name}
              subtitle={mcp.url}
              selected={selected === index}
              onClick={() => setSelected(index)}
            />
          ))}
          <ListAdd current={selected === -1} onClick={() => setSelected(-1)}>
            Připojit server
          </ListAdd>
        </>
      }
    >
      {selected === undefined ? (
        <Empty>Vyber MCP server nebo připoj nový.</Empty>
      ) : (
        <McpEditor key={selected} index={selected} done={() => setSelected(undefined)} />
      )}
    </Split>
  )
}

export function WorkspaceHistory() {
  const { workspace, view, manager, action, run, confirm, onClose, now } = useWorkspaceControls()
  const [chosen, setSelected] = useState<string>()
  const [details, setDetails] = useState<unknown>()
  const jobs = view.runs.filter((item) => item.workspaceId === workspace.id)
  const pipelines = view.pipelines.filter((item) => item.workspaceId === workspace.id)
  const entries = [
    ...jobs.map((job) => ({ id: job.id, title: job.provider, status: job.status, createdAt: job.createdAt })),
    ...pipelines.map((pipeline) => ({
      id: pipeline.id,
      title: pipeline.pipeline.name,
      status: pipeline.status,
      createdAt: pipeline.createdAt
    }))
  ]
    .toSorted((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100)
  const selected = chosen ?? entries[0]?.id
  const job = jobs.find((item) => item.id === selected)
  const pipeline = pipelines.find((item) => item.id === selected)
  const entry = entries.find((item) => item.id === selected)
  const duplicate = (op: string) =>
    confirm(
      op === "abandon" ? "Opustit původní běh?" : "Zopakovat krok?",
      "Původní akce mohla proběhnout a agent může stále pracovat. Pokračování ji může provést podruhé.",
      op === "abandon" ? "Opustit běh" : "Zopakovat krok",
      () => action(op, { id: selected, acknowledgeDuplicate: true })
    )
  return (
    <Split
      detail={chosen !== undefined}
      onBack={() => setSelected(undefined)}
      list={
        <>
          <div className="ws-list-head">Historie běhů</div>
          {entries.map((item) => (
            <Item
              key={item.id}
              title={item.title}
              subtitle={`${stateLabel[item.status]} · ${shortTime(item.createdAt, now)}`}
              selected={item.id === selected}
              onClick={() => {
                setSelected(item.id)
                setDetails(undefined)
              }}
            />
          ))}
          {!entries.length && <Empty>Zatím tu není žádný běh.</Empty>}
        </>
      }
    >
      {!entry ? (
        <Empty>Vyber běh pro zobrazení průběhu a možností obnovy.</Empty>
      ) : (
        <div className="ws-run ws-scroll">
          <Heading title={entry.title} hint={stateLabel[entry.status]} />
          <div className="ws-fields">
            <dl className="ws-facts ws-facts-card">
              <dt>Začátek</dt>
              <dd>{new Date(entry.createdAt).toLocaleString("cs")}</dd>
              <dt>ID běhu</dt>
              <dd>
                <code>{entry.id}</code>
              </dd>
            </dl>
            {job && (
              <>
                {job.reason && <p>{job.reason}</p>}
                {details !== undefined && <pre>{JSON.stringify(details, null, 2)}</pre>}
              </>
            )}
            {pipeline && (
              <>
                <p>
                  Krok {Math.min(pipeline.index + 1, pipeline.pipeline.steps.length)} z {pipeline.pipeline.steps.length}
                </p>
                {pipeline.error && <p role="alert">{pipeline.error}</p>}
                <h3>Událost</h3>
                <pre>{JSON.stringify(pipeline.event, null, 2)}</pre>
                <h3>Výstupy kroků</h3>
                <pre>{JSON.stringify(pipeline.outputs, null, 2)}</pre>
              </>
            )}
          </div>
          <footer className="ws-footer ws-run-actions">
            {job && details === undefined && (
              <button
                className="btn"
                onClick={() =>
                  void run(
                    async () => setDetails(await workspaceRequest(`/api/workspaces/runs/${job.id}`)),
                    "Průběh načten"
                  )
                }
              >
                Načíst průběh
              </button>
            )}
            {pipeline && manager && (
              <>
                {pipeline.status === "approval" && (
                  <button className="btn pri" onClick={() => void run(() => action("approve", { id: selected }))}>
                    Schválit krok
                  </button>
                )}
                {pipeline.status === "failed" && (
                  <button className="btn" onClick={() => void run(() => action("retry", { id: selected }))}>
                    Opakovat selhaný krok
                  </button>
                )}
                {pipeline.status === "unknown" && (
                  <>
                    <button
                      className="btn"
                      onClick={() =>
                        confirm(
                          "Potvrdit dokončení?",
                          "Tím potvrdíš, že akce skutečně proběhla. Pipeline bude pokračovat dalším krokem.",
                          "Potvrdit dokončení",
                          () => action("complete", { id: selected })
                        )
                      }
                    >
                      Potvrdit dokončení
                    </button>
                    <button className="btn danger" onClick={() => duplicate("retry")}>
                      Vědomě zopakovat
                    </button>
                  </>
                )}
                {!["done", "cancelled"].includes(pipeline.status) && (
                  <button className="btn" onClick={() => void run(() => action("cancel", { id: selected }))}>
                    Zrušit běh
                  </button>
                )}
                <button
                  className="btn"
                  onClick={() =>
                    confirm(
                      "Spustit pipeline znovu?",
                      "Vznikne nový běh se stejnou událostí. Akce se mohou provést podruhé.",
                      "Spustit znovu",
                      () => action("replay", { id: selected })
                    )
                  }
                >
                  Spustit znovu
                </button>
              </>
            )}
            <a className="btn" href={apiUrl("/") + `#${job?.threadId ?? pipeline?.threadId}`} onClick={onClose}>
              Otevřít thread
            </a>
            {job && ["running", "interrupted"].includes(job.status) && (manager || job.actorId === view.account.id) && (
              <button className="btn danger" onClick={() => duplicate("abandon")}>
                Opustit původní běh
              </button>
            )}
          </footer>
        </div>
      )}
    </Split>
  )
}
