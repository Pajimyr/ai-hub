import { getDocumentAsync } from "expo-document-picker"
import { File } from "expo-file-system"
import { useState } from "react"
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View,
} from "react-native"
import type { Approval, Attachment, Decision, Message, Thread, UpdateThreadBody } from "../../desktop/src/shared/schema"
import { threadDefaults } from "../../desktop/src/shared/thread-defaults"
import { isDraft, isRunning, sectionOf } from "../../desktop/src/shared/threads"
import type { WorkerInfo, Workspace } from "../../desktop/src/shared/workspaces"
import { request, type Connection } from "./api"
import { useThreadStream } from "./session"
import { Button, Glass, styles, usePalette } from "./ui"

const sections = { pinned: "Připnutý", active: "Aktivní", snoozed: "Odložený", settled: "Uzavřený" }
const maximumAttachmentBytes = 20 * 1024 * 1024

type PendingFile = { name: string; uri: string; size?: number }

export function Threads({ connection, active, workspace, workers, advanced }: {
  connection: Connection
  active: boolean
  workspace: Workspace
  workers: readonly WorkerInfo[]
  advanced: (thread: string) => void
}) {
  const palette = usePalette()
  const { state, error: streamError } = useThreadStream(connection, workspace.id, active)
  const [selected, setSelected] = useState<Thread>()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const thread = selected ? state.threads[selected.id] ?? selected : undefined
  const send = <T,>(path: string, method: string, body?: unknown) =>
    request<T>(connection, path, { method, body, workspace: workspace.id })
  const normalized = search.trim().toLocaleLowerCase()
  const threads = Object.values(state.threads).filter(item => !isDraft(item) && (!normalized ||
    item.title.toLocaleLowerCase().includes(normalized) || item.messages.some(message => message.text.toLocaleLowerCase().includes(normalized))
  )).sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || b.updatedAt - a.updatedAt)

  if (thread) return <Conversation
    key={thread.id}
    thread={thread}
    connected={state.connected}
    approvals={state.approvals[thread.id] ?? []}
    streamError={streamError}
    working={state.activity[thread.id]}
    workers={workers.filter(worker => worker.enabled !== false && worker.approved.includes(workspace.id) && worker.workspaces.includes(workspace.id))}
    send={send}
    close={() => setSelected(undefined)}
    advanced={() => advanced(thread.id)}
  />

  const open = (item: Thread) => {
    setSelected(item)
    void send(`/api/threads/${encodeURIComponent(item.id)}`, "PATCH", { visited: true }).catch(() => {})
  }
  const create = async () => {
    const defaults = threadDefaults(state.settings, state.harnesses)
    if (!defaults) {
      setError("Nejdřív přiřaď workspace zapnutý worker v Nastavení → Workery.")
      return
    }
    setCreating(true)
    setError("")
    try {
      const item = await send<Thread>("/api/threads", "POST", defaults)
      setSelected(item)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setCreating(false) }
  }
  return <FlatList
    data={threads}
    keyExtractor={item => item.id}
    contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={{ gap: 12 }}>
      <View style={styles.row}>
        <Text style={[styles.title, { color: palette.text, flex: 1 }]}>Thready</Text>
        <Button label="Nový thread" onPress={() => { void create() }} disabled={creating || !state.settings || !state.connected} />
      </View>
      <TextInput accessibilityLabel="Hledat v threadech" placeholder="Hledat v threadech" value={search} onChangeText={setSearch}
        placeholderTextColor={palette.muted} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
      {!!(error || streamError) && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error || streamError}</Text>}
      {!state.loaded && !streamError && <ActivityIndicator />}
    </View>}
    ListEmptyComponent={state.loaded ? <Text style={{ color: palette.muted }}>{search.trim() ? "Žádné výsledky." : "Zatím tu nejsou žádné thready."}</Text> : undefined}
    renderItem={({ item }) => <Pressable
      accessibilityRole="button"
      onPress={() => open(item)}
      style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border }]}
    >
      <Text numberOfLines={2} style={[styles.heading, { color: palette.text }]}>{item.title}</Text>
      <Text style={{ color: palette.muted }}>{[
        state.projects.find(project => project.id === item.projectId)?.name,
        item.provider,
        state.approvals[item.id]?.length ? "Čeká na odpověď" : isRunning(item) ? "Pracuje" : sections[sectionOf(item, Date.now())],
      ].filter(Boolean).join(" · ")}</Text>
    </Pressable>}
  />
}

type Send = <T>(path: string, method: string, body?: unknown) => Promise<T>
type ChatProps = {
  thread: Thread
  connected: boolean
  approvals: readonly Approval[]
  streamError: string
  working?: string
  workers: readonly WorkerInfo[]
  send: Send
  close: () => void
  advanced: () => void
}

function Conversation({ thread, connected, approvals, streamError, working, workers, send, close, advanced }: ChatProps) {
  const palette = usePalette()
  const [text, setText] = useState("")
  const [files, setFiles] = useState<PendingFile[]>([])
  const [uploaded, setUploaded] = useState<Record<string, Attachment>>({})
  const [worker, setWorker] = useState<string>()
  const [options, setOptions] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const path = `/api/threads/${encodeURIComponent(thread.id)}`
  const currentWorker = workers.find(item => item.id === worker && item.providers.some(provider => provider.id === thread.provider))

  const perform = async (action: () => Promise<unknown>) => {
    setPending(true)
    setError("")
    try { await action() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setPending(false) }
  }
  const patch = (body: UpdateThreadBody) => send(path, "PATCH", body)
  const attach = () => perform(async () => {
    const picked = await getDocumentAsync({ copyToCacheDirectory: true, multiple: true })
    if (picked.canceled) return
    const next = picked.assets.filter(asset => !files.some(file => file.uri === asset.uri))
    if (files.length + next.length > 10) throw new Error("Ke zprávě lze přidat nejvýše 10 příloh.")
    if (next.some(asset => (asset.size ?? new File(asset.uri).size) > maximumAttachmentBytes)) throw new Error("Příloha může mít nejvýše 20 MB.")
    setFiles([...files, ...next])
  })
  const submit = () => perform(async () => {
    const attachments: string[] = []
    for (const file of files) {
      const existing = uploaded[file.uri]
      if (existing) { attachments.push(existing.id); continue }
      const attachment = await send<Attachment>(`${path}/attachments`, "POST", { name: file.name, data: await new File(file.uri).base64() })
      attachments.push(attachment.id)
      setUploaded(previous => ({ ...previous, [file.uri]: attachment }))
    }
    await send(`${path}/messages`, "POST", {
      text: text.trim(), attachments, ...(currentWorker ? { workerId: currentWorker.id } : {}),
    })
    setText("")
    setFiles([])
    setUploaded({})
  })

  return <KeyboardAvoidingView style={styles.screen} keyboardVerticalOffset={14} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View style={[styles.row, { paddingHorizontal: 13 }]}>
      <Button label="Thready" onPress={close} />
      <Text numberOfLines={1} style={[styles.heading, { flex: 1, color: palette.text }]}>{thread.title}</Text>
      <Button label="Volby" onPress={() => setOptions(!options)} />
    </View>
    {options && <ScrollView style={{ maxHeight: 220 }} contentContainerStyle={styles.content}>
      <View style={styles.row}>
        <Button label={thread.pinnedAt ? "Odepnout" : "Připnout"} disabled={!connected || pending} onPress={() => {
          void perform(() => patch({ pinned: !thread.pinnedAt }))
        }} />
        <Button label={thread.settledAt ? "Znovu otevřít" : "Uzavřít"} disabled={!connected || pending} onPress={() => {
          void perform(() => patch({ settled: !thread.settledAt }))
        }} />
        <Button label="Rozšířený thread" onPress={advanced} />
      </View>
      {!!workers.length && <View style={styles.row}>
        <Button label="Výchozí worker" selected={!currentWorker} onPress={() => setWorker(undefined)} />
        {workers.filter(item => item.providers.some(provider => provider.id === thread.provider)).map(item =>
          <Button key={item.id} label={item.name} selected={currentWorker?.id === item.id} onPress={() => setWorker(item.id)} />)}
      </View>}
    </ScrollView>}
    <FlatList
      inverted={thread.messages.length > 0}
      data={[...thread.messages].reverse()}
      keyExtractor={item => item.id}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item }) => <MessageCard message={item} openAttachment={advanced} />}
      ListEmptyComponent={<Text style={{ color: palette.muted }}>Napiš první zprávu.</Text>}
    />
    {!!approvals.length && <ScrollView style={{ maxHeight: 250 }} contentContainerStyle={styles.content}>
      {approvals.map(approval => <ApprovalCard key={approval.id} approval={approval} disabled={!connected || pending}
        decide={decision => { void perform(() => send(`${path}/approvals/${encodeURIComponent(approval.id)}`, "POST", decision)) }} />)}
    </ScrollView>}
    <Glass style={styles.glass}>
      {(working || streamError || error || !connected) && <Text accessibilityLiveRegion="polite" style={{
        color: error || streamError ? palette.danger : palette.muted,
      }}>{error || streamError || (!connected ? "Připojuji se…" : activityLabel(working))}</Text>}
      <TextInput accessibilityLabel="Zpráva" value={text} onChangeText={setText} multiline placeholder="Napiš zprávu…"
        placeholderTextColor={palette.muted} style={[styles.input, { maxHeight: 120, color: palette.text, borderColor: palette.border }]} />
      {!!files.length && <View style={styles.row}>{files.map(file => <Button key={file.uri} label={`Odebrat ${file.name}`}
        disabled={pending} onPress={() => setFiles(current => current.filter(item => item.uri !== file.uri))} />)}</View>}
      <View style={styles.row}>
        <Button label="Příloha" disabled={pending} onPress={() => { void attach() }} />
        <Button label="Odeslat" disabled={!connected || pending || (!text.trim() && !files.length)} onPress={() => { void submit() }} />
        {isRunning(thread) && <Button label="Zastavit" disabled={!connected || pending} onPress={() => {
          void perform(() => send(`${path}/interrupt`, "POST", {}))
        }} />}
      </View>
    </Glass>
  </KeyboardAvoidingView>
}

function activityLabel(activity?: string) {
  switch (activity) {
    case "thinking": return "Přemýšlí…"
    case "writing": return "Píše…"
    case "working": return "Pracuje…"
    case "waiting": return "Čeká…"
    default: return ""
  }
}

function MessageCard({ message, openAttachment }: { message: Message; openAttachment: () => void }) {
  const palette = usePalette()
  const parts = message.parts ?? []
  return <View style={[styles.panel, { borderColor: palette.border, backgroundColor: palette.panel }]}>
    <Text style={{ color: palette.accent, fontWeight: "700" }}>{message.role === "user" ? "Ty" : message.provider ?? "Agent"}</Text>
    {parts.length ? parts.map((part, index) => part.type === "text"
      ? <Text key={index} selectable style={[styles.body, { color: palette.text }]}>{part.text}</Text>
      : <View key={part.id} style={[styles.panel, { borderColor: palette.border }]}>
        <Text selectable style={{ color: palette.text }}>{part.name} · {part.summary}</Text>
        <Text selectable style={{ color: palette.muted }}>{part.output || part.detail || part.status}</Text>
      </View>)
      : <Text selectable style={[styles.body, { color: palette.text }]}>{message.text}</Text>}
    {!!message.error && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{message.error}</Text>}
    {message.attachments?.map(attachment => <Button key={attachment.id} label={attachment.name} onPress={openAttachment} />)}
  </View>
}

function ApprovalCard({ approval, disabled, decide }: {
  approval: Approval
  disabled: boolean
  decide: (decision: Decision) => void
}) {
  const palette = usePalette()
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  return <View style={[styles.panel, { borderColor: palette.border, backgroundColor: palette.panel }]}>
    <Text style={[styles.heading, { color: palette.text }]}>{approval.title}</Text>
    {!!approval.detail && <Text selectable style={{ color: palette.text }}>{approval.detail}</Text>}
    {approval.questions?.map(question => <View key={question.id} style={{ gap: 7 }}>
      <Text style={{ color: palette.text }}>{question.question}</Text>
      <View style={styles.row}>{question.options.map(option => <Button key={option.label} label={option.label}
        selected={answers[question.id]?.includes(option.label)} disabled={disabled}
        onPress={() => setAnswers(current => {
          const prior = current[question.id] ?? []
          const next = !question.multiSelect ? [option.label]
            : prior.includes(option.label) ? prior.filter(value => value !== option.label) : [...prior, option.label]
          return { ...current, [question.id]: next }
        })} />)}</View>
    </View>)}
    <View style={styles.row}>
      {approval.questions ? <Button label="Odpovědět" disabled={disabled || approval.questions.some(question => !answers[question.id]?.length)}
        onPress={() => decide({
          behavior: "allow",
          answers: Object.fromEntries(Object.entries(answers).map(([id, values]) => [id, values.join(", ")])),
        })} /> : <Button label="Povolit" disabled={disabled} onPress={() => decide({ behavior: "allow" })} />}
      {approval.canRemember && !approval.questions &&
        <Button label="Povolit pro chat" disabled={disabled} onPress={() => decide({ behavior: "allow-always" })} />}
      <Button label="Zamítnout" disabled={disabled} onPress={() => decide({ behavior: "deny" })} />
    </View>
  </View>
}
