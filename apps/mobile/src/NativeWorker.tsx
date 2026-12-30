import { useEffect, useRef, useState } from "react"
import { Text, TextInput, View } from "react-native"
import { registeredWorkerEndpoints, registeredConnectionBlocked, relevantWorkers, type RelevantWorker } from "./worker-discovery"
import type { StoredConnection } from "./connection-store"
import { writeDraft } from "./drafts"
import { randomUUID } from "expo-crypto"
import type { DeviceWorkerState } from "../../desktop/src/shared/device-worker"
import type { MobileReplica } from "./evolu-runtime"
import {
  WorkerAuthorizationError,
  workerEndpoint,
  workerRequest,
} from "./worker-client"
import { Button, Glass, IconButton, Sheet, styles, usePalette } from "./ui"

import {
  forgetWorkerCredentials,
  saveWorkerCredentials,
  loadWorkerCredentials,
  workerVaultGeneration,
} from "./worker-vault"

export function NativeWorker({
  replica,
  workspaceId,
  threadId,
  onThread,
  visible,
}: {
  replica: MobileReplica
  workspaceId: string
  threadId?: string
  visible: boolean
  onThread: (id: string) => void
}) {
  const palette = usePalette()
  const [discovered, setDiscovered] = useState(false)
  const [registeredEndpoints, setRegisteredEndpoints] = useState<string[]>([])
  const [workers, setWorkers] = useState<RelevantWorker[]>([])
  const [connection, setConnection] = useState<StoredConnection | null>()
  const [authorizationMissing, setAuthorizationMissing] = useState(false)
  const blocked = !!connection && registeredConnectionBlocked(
    connection.endpoint, registeredEndpoints, workers,
  )
  const [state, setState] = useState<DeviceWorkerState>()
  const [endpoint, setEndpoint] = useState("")
  const [token, setToken] = useState("")
  const [drafts, setDrafts] = useState<ReadonlyMap<string | undefined, string>>(
    () => new Map(),
  )
  const prompt = drafts.get(threadId) ?? ""
  // Each render captures its thread key, including asynchronous send completion.
  const setPrompt = (text: string) =>
    setDrafts((current) => writeDraft(current, threadId, text))
  const [model, setModel] = useState("default")
  const [root, setRoot] = useState<string>()
  const [provider, setProvider] = useState<"claude" | "codex">()
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [config, setConfig] = useState(false)
  const [controls, setControls] = useState(false)
  const [height, setHeight] = useState(44)
  const ingestion = useRef(Promise.resolve())
  const seen = useRef(new Map<string, { count: number; status: string }>())
  const live = useRef(true)
  const vaultGeneration = useRef(workerVaultGeneration())
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const save = async (value: StoredConnection) => {
    if (!live.current) throw new Error("Obrazovka byla uzavřena.")
    await saveWorkerCredentials(
      replica.ownerId,
      JSON.stringify(value),
      vaultGeneration.current,
    )
    if (live.current) setConnection(value)
  }
  useEffect(() => {
    let stopped = false
    void loadWorkerCredentials(replica.ownerId, workspaceId)
      .then(saved => { if (!stopped) setConnection(saved) })
      .catch(() => {
        if (!stopped) {
          setConnection(null)
          setError("Připojení workeru nelze otevřít ze SecureStore.")
        }
      })
    return () => {
      stopped = true
    }
  }, [replica.ownerId, workspaceId])
  useEffect(() => {
    let stopped = false
    const discover = async () => {
      const [personal, assignments, workspaces] = await Promise.all([replica.rows("worker", true), replica.rows("workspaceWorker", true), replica.rows("workspace")])
      const workspace = workspaces.find(row => row.sourceId === workspaceId || row.id === workspaceId)
      const preferred = workspace && "mainWorkerId" in workspace ? String(workspace.mainWorkerId ?? "") : undefined
      const found = relevantWorkers(personal, assignments, workspaceId, replica.ownerId, preferred, String(workspace?.ownerId ?? ""))
      if (!stopped) {
        setWorkers(found)
        setRegisteredEndpoints(registeredWorkerEndpoints(personal, assignments, replica.ownerId))
        setDiscovered(true)
      }
    }
    void discover().catch(() => {})
    const timer = setInterval(() => { void discover().catch(() => {}) }, 2000)
    return () => { stopped = true; clearInterval(timer) }
  }, [replica, workspaceId])
  const preferredEndpoint = workers.find(worker => worker.endpoint)?.endpoint ?? ""
  useEffect(() => { setEndpoint(preferredEndpoint) }, [preferredEndpoint])
  const ingest = (next: DeviceWorkerState, saved: StoredConnection) => {
    const task = ingestion.current.then(async () => {
      const receipt = saved.receipt
      const run =
        receipt && next.runs.find((item) => item.runId === receipt.runId)
      if (!run) return
      const previous = seen.current.get(run.runId)
      if (
        previous &&
        (previous.count > run.events.length ||
          (previous.count === run.events.length &&
            previous.status === run.status))
      )
        return
      const text = run.events
        .flatMap((event) => (event.type === "delta" ? [event.text] : []))
        .join("")
      const failure = run.events.find((event) => event.type === "error")
      const session = run.events.find((event) => event.type === "session")
      const completed = run.events.some((event) => event.type === "completed")
      await replica.writeTurn(
        {
          workspaceId,
          threadId: run.threadId,
          runId: run.runId,
          prompt: run.prompt,
          provider: run.provider,
          model: run.model,
          cwd: run.cwd,
          mode: run.mode,
          createdAt: receipt!.createdAt,
        },
        {
          text,
          status:
            run.status === "running"
              ? "streaming"
              : failure
                ? "error"
                : completed && run.status === "done"
                  ? "done"
                  : "interrupted",
          ...(session?.type === "session" ? { sessionId: session.id } : {}),
          ...(failure?.type === "error" ? { error: failure.message } : {}),
        },
      )
      seen.current.set(run.runId, {
        count: run.events.length,
        status: run.status,
      })
    })
    ingestion.current = task.catch(() => {})
    return task
  }
  useEffect(() => {
    if (!connection || !discovered || blocked) { setState(undefined); return }
    let stopped = false,
      timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const next = await workerRequest(
          connection,
          replica.ownerId,
          workspaceId,
        )
        if (stopped) return
        await ingest(next, connection)
        if (!stopped) {
          setState(next)
          setAuthorizationMissing(false)
          setError("")
        }
      } catch (cause) {
        if (!stopped) {
          setState(undefined)
          setAuthorizationMissing(cause instanceof WorkerAuthorizationError)
          setError(
            cause instanceof Error ? cause.message : "Worker není dostupný.",
          )
        }
      }
      if (!stopped)
        timer = setTimeout(() => {
          void poll()
        }, 1500)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [connection, replica, workspaceId, discovered, blocked])
  const connect = async () => {
    setPending(true)
    setError("")
    try {
      const saved = {
        endpoint: workerEndpoint(endpoint),
        token: token.trim(),
        workspaceId,
      }
      if (registeredConnectionBlocked(saved.endpoint, registeredEndpoints, workers))
        throw new Error("Worker je vypnutý nebo nepatří tomuto workspace.")
      const next = await workerRequest(saved, replica.ownerId, workspaceId)
      const last = next.runs.at(-1)
      await save(
        last
          ? {
              ...saved,
              receipt: {
                runId: last.runId,
                threadId: last.threadId,
                createdAt: last.createdAt,
              },
            }
          : saved,
      )
      setState(next)
      setToken("")
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Připojení se nezdařilo.",
      )
    } finally {
      setPending(false)
    }
  }
  const send = async () => {
    if (!connection || !state || blocked) return
    setPending(true)
    setError("")
    try {
      const selectedProvider = provider ?? state.grant.providers[0]!
      const cwd = root ?? state.grant.roots[0]!
      const selectedThread = threadId ?? randomUUID(),
        runId = randomUUID(),
        createdAt = Date.now()
      const turn = {
        version: 1 as const,
        accountId: replica.ownerId,
        workspaceId,
        threadId: selectedThread,
        runId,
        createdAt,
        prompt: prompt.trim(),
        provider: selectedProvider,
        model,
        cwd,
        mode:
          state.grant.maxMode === "plan" ||
          (await replica.workspaceMode(workspaceId)) === "plan"
            ? ("plan" as const)
            : ("ask" as const),
      }
      // Build history before appending the new message. Credentials are never in this payload.
      const instructions = await replica.instructions(
        workspaceId,
        selectedThread,
      )
      const saved = {
        ...connection,
        receipt: { runId, threadId: selectedThread, createdAt },
      }
      await save(saved)
      await replica.writeTurn(turn, { text: "", status: "streaming" })
      onThread(selectedThread)
      const next = await workerRequest(saved, replica.ownerId, workspaceId, {
        action: "submit",
        turn: { ...turn, instructions },
      })
      await ingest(next, saved)
      if (live.current) {
        setState(next)
        setPrompt("")
      }
    } catch (cause) {
      if (live.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Odeslání není potvrzené. Ověř stav nebo zruš čekající běh; neopakuje se automaticky.",
        )
    } finally {
      if (live.current) setPending(false)
    }
  }
  const action = async (decision?: "allow" | "deny") => {
    if (!connection?.receipt || blocked) return
    setPending(true)
    try {
      const run = state?.runs.find(
        (item) => item.runId === connection.receipt!.runId,
      )
      const command =
        decision && run?.approval
          ? {
              action: "decision" as const,
              runId: run.runId,
              approvalId: run.approval.id,
              decision: { behavior: decision },
            }
          : { action: "cancel" as const, runId: connection.receipt.runId }
      const next = await workerRequest(
        connection,
        replica.ownerId,
        workspaceId,
        command,
      )
      await ingest(next, connection)
      setState(next)
      if (!decision) {
        if (!next.runs.some((item) => item.runId === connection.receipt!.runId))
          await replica.interruptReceipt(workspaceId, connection.receipt)
        const { receipt: _receipt, ...saved } = connection
        await save(saved)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Příkaz se nezdařil.")
    } finally {
      setPending(false)
    }
  }
  const run =
    connection?.receipt &&
    state?.runs.find((item) => item.runId === connection.receipt!.runId)
  const busy = !!connection?.receipt && (!run || run.status === "running")
  const inputStyle = [
    styles.input,
    { color: palette.text, borderColor: palette.border },
  ]
  const connectionLabel = (() => {
    if (blocked) return "Uložený worker je vypnutý nebo nepatří tomuto workspace"
    if (connection === undefined || !discovered) return "Načítám připojení…"
    if (connection) return authorizationMissing
      ? "Worker nalezen · chybí povolení zařízení" : "Worker je nedostupný"
    return workers.length ? "Worker nalezen · chybí povolení zařízení"
      : "Pro tento workspace nebyl nalezen zapnutý worker"
  })()
  return (
    <>
      {visible && (
        <Glass
          style={[
            styles.glass,
            {
              padding: 12,
              marginBottom: 8,
              borderWidth: 0.5,
              borderColor: palette.border,
            },
          ]}
        >
          {!!workers.length && <Text style={{ color: palette.muted }}>{workers.map(worker => worker.name).join(", ")}</Text>}
          {!!error && (
            <Text
              accessibilityRole="alert"
              style={{ color: palette.danger, padding: 6 }}
            >
              {error}
            </Text>
          )}
          {run?.status === "running" && run.approval && (
            <View style={[styles.panel, { borderColor: palette.accent }]}>
              <Text style={[styles.heading, { color: palette.text }]}>
                {run.approval.request.title}
              </Text>
              <Text selectable style={{ color: palette.muted }}>
                {run.approval.request.detail}
              </Text>
              {!run.approval.request.questions?.length && (
                <Button
                  label="Povolit jednou"
                  disabled={pending}
                  onPress={() => {
                    void action("allow")
                  }}
                />
              )}
              <Button
                label="Odmítnout"
                disabled={pending}
                onPress={() => {
                  void action("deny")
                }}
              />
            </View>
          )}
          {!connection || !state || blocked ? (
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Text style={{ color: palette.muted }}>
                {connectionLabel}
              </Text>
              <Button label="Nastavit worker" onPress={() => setConfig(true)} />
            </View>
          ) : (
            <>
              <TextInput
                accessibilityLabel="Zpráva workeru"
                placeholder={busy ? "Worker pracuje…" : "Napiš zprávu…"}
                multiline
                value={prompt}
                onChangeText={setPrompt}
                maxLength={10000}
                editable={!busy && !pending}
                onContentSizeChange={(e) =>
                  setHeight(
                    Math.min(
                      140,
                      Math.max(44, e.nativeEvent.contentSize.height),
                    ),
                  )
                }
                style={{
                  color: palette.text,
                  fontSize: 17,
                  lineHeight: 23,
                  padding: 10,
                  height,
                }}
                placeholderTextColor={palette.muted}
              />
              <View
                style={[
                  styles.row,
                  { justifyContent: "space-between", flexWrap: "nowrap" },
                ]}
              >
                <View style={[styles.row, { flex: 1, flexWrap: "nowrap" }]}>
                  <IconButton
                    label="Nastavení workeru"
                    name="slider.horizontal.3"
                    fallback="⚙"
                    onPress={() => setConfig(true)}
                  />
                  <View style={{ flex: 1 }}>
                    <Button
                      label={`${provider ?? state.grant.providers[0]} · ${model}`}
                      onPress={() => setControls(true)}
                    />
                  </View>
                </View>
                {busy ? (
                  <Button
                    label="Zastavit"
                    disabled={pending}
                    onPress={() => {
                      void action()
                    }}
                  />
                ) : (
                  <Button
                    primary
                    label={pending ? "…" : "↑ Odeslat"}
                    disabled={pending || !prompt.trim() || !model.trim()}
                    onPress={() => {
                      void send()
                    }}
                  />
                )}
              </View>
            </>
          )}
        </Glass>
      )}
      <Sheet
        title="Worker zařízení"
        visible={config}
        close={() => setConfig(false)}
      >
        {connection && !authorizationMissing ? (
          <>
            <Text style={[styles.heading, { color: palette.text }]}>
              {workers.find(worker => worker.endpoint === connection.endpoint)?.name ?? "Připojený worker"}
            </Text>
            <Text selectable style={{ color: palette.muted }}>
              {connection.endpoint}
            </Text>
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: palette.danger }}>
                {error}
              </Text>
            )}
            <Button
              label="Model a projekt"
              onPress={() => {
                setConfig(false)
                setControls(true)
              }}
            />
            {!busy && (
              <Button
                label="Zapomenout worker"
                disabled={pending}
                onPress={() => {
                  void forgetWorkerCredentials(replica.ownerId, workspaceId).then(
                    () => {
                      vaultGeneration.current = workerVaultGeneration()
                      setConnection(null)
                      setState(undefined)
                    },
                    () => setError("Připojení nelze odstranit."),
                  )
                }}
              />
            )}
          </>
        ) : (
          <>
            {workers.map(worker => <Button key={worker.id} label={`${worker.name}${worker.endpoint ? "" : " · HTTPS adresa chybí"}`} disabled={!worker.endpoint} onPress={() => setEndpoint(worker.endpoint!)} />)}
            <Text style={[styles.body, { color: palette.muted }]} >
              Připoj zařízení pomocí samostatného povolení pro tento účet a
              workspace. Hlavní token workeru zde nefunguje.
            </Text>
            <Text selectable style={{ color: palette.muted }}>
              Účet: {replica.ownerId}
              {"\n"}Workspace: {workspaceId}
            </Text>
            <TextInput
              accessibilityLabel="HTTPS worker"
              placeholder="https://worker.example.com"
              value={endpoint}
              onChangeText={setEndpoint}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={inputStyle}
              placeholderTextColor={palette.muted}
            />
            <TextInput
              accessibilityLabel="Token zařízení"
              placeholder="Token zařízení"
              value={token}
              onChangeText={setToken}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              style={inputStyle}
              placeholderTextColor={palette.muted}
            />
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: palette.danger }}>
                {error}
              </Text>
            )}
            <Button
              label={pending ? "Připojuji…" : "Připojit worker"}
              disabled={pending || !endpoint || !token}
              onPress={() => {
                void connect()
              }}
            />
          </>
        )}
      </Sheet>
      <Sheet
        title="Model a projekt"
        visible={controls}
        close={() => setControls(false)}
      >
        <Text style={[styles.heading, { color: palette.text }]}>
          Poskytovatel
        </Text>
        {state?.grant.providers.map((item) => (
          <Button
            key={item}
            label={item}
            selected={item === (provider ?? state.grant.providers[0])}
            disabled={busy || pending}
            onPress={() => setProvider(item)}
          />
        ))}
        <Text style={[styles.heading, { color: palette.text }]}>Model</Text>
        <TextInput
          accessibilityLabel="Model"
          value={model}
          onChangeText={setModel}
          editable={!busy && !pending}
          style={inputStyle}
        />
        <Text style={[styles.heading, { color: palette.text }]}>Projekt</Text>
        {state?.grant.roots.map((item) => (
          <Button
            key={item}
            label={item}
            selected={item === (root ?? state.grant.roots[0])}
            disabled={busy || pending}
            onPress={() => setRoot(item)}
          />
        ))}
      </Sheet>
    </>
  )
}
