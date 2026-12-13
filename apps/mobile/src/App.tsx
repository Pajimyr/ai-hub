import * as SecureStore from "expo-secure-store"
import { useEffect, useMemo, useState } from "react"
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import { WebView } from "react-native-webview"
import { browserSource, parseConnection, request, type Connection, type Profile } from "./api"
import { useForeground, useWorkspaces } from "./session"
import { Threads } from "./Threads"
import { Button, Glass, styles, usePalette } from "./ui"

const connectionKey = "ai-hub.mobile.connection"
type BrowserRoute = { workspace?: string; thread?: string }

export function App() {
  return <SafeAreaProvider><Root /></SafeAreaProvider>
}

function Root() {
  const palette = usePalette()
  const [connection, setConnection] = useState<Connection | null>()
  useEffect(() => {
    void SecureStore.getItemAsync(connectionKey).then(value => {
      if (!value) return null
      const stored: Connection = JSON.parse(value)
      return parseConnection(stored.origin, stored.token)
    }).then(setConnection, () => setConnection(null))
  }, [])
  return <SafeAreaView style={[styles.screen, { backgroundColor: palette.background }]}>
    {connection === undefined ? <ActivityIndicator /> : connection
      ? <Hub connection={connection} disconnect={async () => {
        await SecureStore.deleteItemAsync(connectionKey)
        setConnection(null)
      }} />
      : <Pair onConnect={setConnection} />}
  </SafeAreaView>
}

function Pair({ onConnect }: { onConnect: (connection: Connection) => void }) {
  const palette = usePalette()
  const [address, setAddress] = useState("")
  const [token, setToken] = useState("")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const connect = async () => {
    setPending(true)
    setError("")
    try {
      const connection = parseConnection(address, token)
      await request<Profile>(connection, "/api/mobile/profile")
      await SecureStore.setItemAsync(connectionKey, JSON.stringify(connection))
      onConnect(connection)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setPending(false) }
  }
  const inputStyle = [styles.input, { color: palette.text, borderColor: palette.border }]
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={[styles.content, { flexGrow: 1, justifyContent: "center" }]} keyboardShouldPersistTaps="handled">
      <Text style={[styles.title, { color: palette.text }]}>AI Hub</Text>
      <Text style={[styles.body, { color: palette.muted }]}>Otevři svůj účet v Electronu a připoj se k jeho mobilní adrese.</Text>
      <TextInput accessibilityLabel="HTTPS adresa" placeholder="https://ai-hub.example.com" value={address} onChangeText={setAddress}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" style={inputStyle} placeholderTextColor={palette.muted} />
      <TextInput accessibilityLabel="Párovací kód" placeholder="Párovací kód" value={token} onChangeText={setToken}
        secureTextEntry autoCapitalize="none" autoCorrect={false} style={inputStyle} placeholderTextColor={palette.muted} />
      <Glass style={styles.glass}>
        <Button label={pending ? "Připojuji…" : "Připojit"} disabled={pending || !address.trim() || !token.trim()} onPress={() => { void connect() }} />
      </Glass>
      {!!error && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text>}
    </ScrollView>
  </KeyboardAvoidingView>
}

function Hub({ connection, disconnect }: { connection: Connection; disconnect: () => Promise<void> }) {
  const palette = usePalette()
  const active = useForeground()
  const { view, error } = useWorkspaces(connection, active)
  const [selected, setSelected] = useState<string>()
  const [workspaces, showWorkspaces] = useState(false)
  const [route, setRoute] = useState<BrowserRoute>()
  const [disconnectError, setDisconnectError] = useState("")
  const workspace = view?.workspaces.find(item => item.id === selected) ?? view?.workspaces[0]

  return <>
    <Glass style={styles.glass}>
      <View style={styles.row}>
        {route ? <Button label="Zpět do AI Hubu" onPress={() => setRoute(undefined)} />
          : <>
            <Button label={workspace?.name ?? "Workspaces"} onPress={() => showWorkspaces(!workspaces)} />
            <Button label="Všechny funkce" onPress={() => setRoute({ workspace: workspace?.id })} />
          </>}
      </View>
    </Glass>
    {route && <Advanced connection={connection} route={route} />}
    <View style={[styles.screen, route && { display: "none" }]}>
      {!!error && <Text accessibilityRole="alert" style={[styles.content, { color: palette.danger }]}>{error}</Text>}
      {workspaces ? <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.heading, { color: palette.text }]}>{view?.account.name ?? "Připojení"}</Text>
        {view?.workspaces.map(item =>
          <Button key={item.id} label={item.name} selected={item.id === workspace?.id} onPress={() => {
            setSelected(item.id)
            showWorkspaces(false)
          }} />
        )}
        <Button label="Odpojit telefon" onPress={() => {
          void disconnect().catch(cause => setDisconnectError(String(cause)))
        }} />
        {!!disconnectError && <Text accessibilityRole="alert" style={{ color: palette.danger }}>{disconnectError}</Text>}
      </ScrollView> : workspace?.pendingSync
        ? <Text style={[styles.content, { color: palette.muted }]}>Workspace se načítá z relaye…</Text>
        : workspace
          ? <Threads key={workspace.id} connection={connection} active={active && !route} workspace={workspace}
              workers={view?.workers ?? []} advanced={thread => setRoute({ workspace: workspace.id, thread })} />
          : <Text style={[styles.content, { color: palette.muted }]}>{view ? "Zatím nemáš žádný workspace." : "Připojuji se k workspace…"}</Text>}
    </View>
  </>
}

function Advanced({ connection, route }: { connection: Connection; route: BrowserRoute }) {
  const source = useMemo(() => browserSource(connection, route.workspace, route.thread), [connection, route])
  const palette = usePalette()
  return <WebView
    source={source}
    originWhitelist={[connection.origin]}
    onShouldStartLoadWithRequest={event => {
      try { return new URL(event.url).origin === connection.origin }
      catch { return false }
    }}
    setSupportMultipleWindows={false}
    allowsLinkPreview={false}
    incognito
    startInLoadingState
    renderError={() => <Text style={[styles.content, { color: palette.danger }]}>Rozšířené rozhraní se nepodařilo otevřít.</Text>}
    style={{ backgroundColor: palette.background }}
  />
}
