import { forgetWorkerCredentials } from "./worker-vault"
import { NativeWorker } from "./NativeWorker"
import * as SecureStore from "expo-secure-store"
import * as E from "@evolu/common-mobile"
import { useEffect, useRef, useState } from "react"
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import { defaultRelayUrls } from "../../desktop/src/shared/evolu/defaults"
import { openMobileReplica, type MobileReplica } from "./evolu-runtime"
import { createMemorySqliteDriver } from "./sqlite"
import { lockManager } from "./locks"
import { readReplicaView, type ReplicaView } from "./replica-view"
import { Button, Glass, styles, usePalette } from "./ui"
import { parseRelay } from "./identity"

const identityKey = "ai-hub.mobile.evolu.identity.v1"
type Identity = { mnemonic: string; relay: string }
const storageOptions: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

export function App() { return <SafeAreaProvider><Root /></SafeAreaProvider> }

function Root() {
  const palette = usePalette()
  const [identity, setIdentity] = useState<Identity | null>()
  const [error, setError] = useState("")
  useEffect(() => {
    void SecureStore.getItemAsync(identityKey, storageOptions).then(value => {
      if (!value) { setIdentity(null); return }
      const saved = JSON.parse(value) as Identity
      setIdentity({ mnemonic: E.Mnemonic.orThrow(saved.mnemonic), relay: parseRelay(saved.relay) })
    }).catch(() => { setError("Uloženou identitu nelze otevřít. Obnov účet pomocí mnemonic."); setIdentity(null) })
  }, [])
  return <SafeAreaView style={[styles.screen, { backgroundColor: palette.background }]}>
    {!!error && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text>}
    {identity === undefined ? <ActivityIndicator /> : identity
      ? <Hub identity={identity} forget={async () => {
        try {
          const owner = E.createAppOwner(E.mnemonicToOwnerSecret(E.Mnemonic.orThrow(identity.mnemonic)))
          await forgetWorkerCredentials(owner.id)
          await SecureStore.deleteItemAsync(identityKey, storageOptions); setIdentity(null)
        }
        catch { setError("Identitu se nepodařilo odstranit ze SecureStore.") }
      }} />
      : <Restore onRestore={async value => {
        await SecureStore.setItemAsync(identityKey, JSON.stringify(value), storageOptions)
        setError(""); setIdentity(value)
      }} />}
  </SafeAreaView>
}

function Restore({ onRestore }: { onRestore: (identity: Identity) => Promise<void> }) {
  const palette = usePalette()
  const [mnemonic, setMnemonic] = useState("")
  const [relay, setRelay] = useState(defaultRelayUrls[0] ?? "")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const restore = async () => {
    setPending(true); setError("")
    try {
      const phrase = E.Mnemonic.fromUnknown(mnemonic.trim().toLowerCase().split(/\s+/).join(" "))
      if (!phrase.ok) throw new Error("Mnemonic není platná. Použij obnovovací frázi svého desktopového účtu.")
      const address = parseRelay(relay)
      await onRestore({ mnemonic: phrase.value, relay: address })
      setMnemonic("")
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Obnova se nezdařila.") }
    finally { setPending(false) }
  }
  const inputStyle = [styles.input, { color: palette.text, borderColor: palette.border }]
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={[styles.content, { flexGrow: 1, justifyContent: "center" }]} keyboardShouldPersistTaps="handled">
      <Text style={[styles.title, { color: palette.text }]}>AI Hub</Text>
      <Text style={[styles.body, { color: palette.muted }]}>Obnov svůj Evolu účet. Použij stejnou mnemonic a relay jako na desktopu. Electron může zůstat zavřený.</Text>
      <TextInput accessibilityLabel="Mnemonic" placeholder="Obnovovací fráze" value={mnemonic} onChangeText={setMnemonic}
        secureTextEntry autoCapitalize="none" autoCorrect={false} spellCheck={false} textContentType="none" style={inputStyle} placeholderTextColor={palette.muted} />
      <TextInput accessibilityLabel="Evolu relay" placeholder="wss://relay.example.com/" value={relay} onChangeText={setRelay}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" style={inputStyle} placeholderTextColor={palette.muted} />
      <Text style={{ color: palette.muted }}>Identita zůstává v SecureStore tohoto zařízení. Konverzace se při každém spuštění znovu načítají z relaye; offline archiv zatím není dostupný.</Text>
      <Glass style={styles.glass}><Button label={pending ? "Otevírám…" : "Obnovit účet"} disabled={pending || !mnemonic.trim()} onPress={() => { void restore() }} /></Glass>
      {!!error && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text>}
    </ScrollView>
  </KeyboardAvoidingView>
}

function Hub({ identity, forget }: { identity: Identity; forget: () => Promise<void> }) {
  const palette = usePalette()
  const [view, setView] = useState<ReplicaView>()
  const replicaRef = useRef<MobileReplica | null>(null)
  const [error, setError] = useState("")
  const [workspaceId, selectWorkspace] = useState<string>()
  const [threadId, selectThread] = useState<string>()
  useEffect(() => {
    let stopped = false, replica: MobileReplica | undefined, timer: ReturnType<typeof setTimeout> | undefined
    const start = async () => {
      replica = await openMobileReplica(identity.mnemonic, [identity.relay], createMemorySqliteDriver, lockManager)
      if (stopped) { await replica.close(); return }
      replicaRef.current = replica
      const refresh = async () => {
        try {
          if (replica!.error()) throw new Error("Evolu nemůže načíst data. Ověř relay a zkus účet znovu otevřít.")
          const next = await readReplicaView(replica!)
          if (!stopped) { setView(next); setError("") }
        } catch { if (!stopped) setError("Synchronizace se nezdařila. Ověř připojení k relay serveru.") }
        if (!stopped) timer = setTimeout(() => { void refresh() }, 1500)
      }
      await refresh()
    }
    void start().catch(() => { if (!stopped) setError("Evolu runtime nelze spustit. Tato verze zařízení ještě nebyla ověřena.") })
    return () => { stopped = true; replicaRef.current = null; clearTimeout(timer); if (replica) void replica.close() }
  }, [identity])
  const workspace = view?.workspaces.find(item => item.id === workspaceId) ?? view?.workspaces[0]
  const scope = workspace?.id === "local" ? "local" : `workspaces/${workspace?.id}`
  const threads = view?.threads.filter(item => item.scope === scope) ?? []
  const thread = threads.find(item => item.id === threadId)
  return <>
    <Glass style={styles.glass}><View style={styles.row}>
      <Text style={[styles.heading, { color: palette.text }]}>{view?.profile?.nickname ?? "Obnovuji účet…"}</Text>
      <Button label="Odhlásit zařízení" onPress={() => { void forget() }} />
    </View></Glass>
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={{ color: palette.muted }}>{identity.relay}</Text>
      {!!error && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text>}
      {!view?.profile && <Text style={{ color: palette.muted }}>Čekám na profil z relaye. Pokud se neobjeví, ověř mnemonic a relay. Nový účet se tímto nevytváří.</Text>}
      {view?.profile && <Text style={{ color: palette.text }}>{view.profile.firstName} {view.profile.lastName}</Text>}
      {view?.workspaces.map(item => <Button key={item.id} label={`${item.name}${item.kind === "shared" ? " · sdílený" : ""}`} selected={item.id === workspace?.id}
        onPress={() => { selectWorkspace(item.id); selectThread(undefined) }} />)}
      {workspace && <Text style={[styles.heading, { color: palette.text }]}>{workspace.name}</Text>}
      {workspace && <Button label="Nová konverzace" onPress={() => selectThread(undefined)} />}
      {threads.map(item => <Button key={item.id} label={item.title || "Konverzace"} selected={item.id === thread?.id} onPress={() => selectThread(item.id)} />)}
      {thread && view?.messages.filter(item => item.threadId === thread.id && item.scope === scope).map(item => <View key={item.id} style={[styles.panel, { borderColor: palette.border }]}>
        <Text style={{ color: palette.muted }}>{item.role}</Text><Text selectable style={[styles.body, { color: palette.text }]}>{item.text}</Text>
      </View>)}
      {workspace && replicaRef.current && <NativeWorker key={workspace.id} replica={replicaRef.current} workspaceId={workspace.id} threadId={threadId} onThread={selectThread} />}
      <Text style={{ color: palette.muted }}>Data jsou jen v paměti. Přílohy, editace workspace a trvalý offline archiv zatím nejsou dostupné.</Text>
      {!!view?.workers.length && <Text style={{ color: palette.muted }}>Workery účtu: {view.workers.map(item => item.name).join(", ")}</Text>}
    </ScrollView>
  </>
}
