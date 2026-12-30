import { forgetWorkerCredentials } from "./worker-vault"
import { NativeWorker } from "./NativeWorker"
import * as SecureStore from "expo-secure-store"
import * as E from "@evolu/common-mobile"
import { useEffect, useRef, useState, type ComponentRef } from "react"
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import { defaultRelayUrls } from "../../desktop/src/shared/evolu/defaults"
import { openMobileReplica, type MobileReplica } from "./evolu-runtime"
import { createMemorySqliteDriver } from "./sqlite"
import { lockManager } from "./locks"
import { readReplicaView, type ReplicaView } from "./replica-view"
import {
  BrandMark,
  Button,
  Glass,
  GlassBackdrop,
  Icon,
  IconButton,
  Notice,
  Sheet,
  styles,
  usePalette,
} from "./ui"
import { libraryRows } from "./library"
import { Markdown } from "./Markdown"
import { parseRelay } from "./identity"

const identityKey = "ai-hub.mobile.evolu.identity.v1"
type Identity = { mnemonic: string; relay: string }
const storageOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
}

export function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  )
}

function Root() {
  const palette = usePalette()
  const [identity, setIdentity] = useState<Identity | null>()
  const [error, setError] = useState("")
  useEffect(() => {
    void SecureStore.getItemAsync(identityKey, storageOptions)
      .then((value) => {
        if (!value) {
          setIdentity(null)
          return
        }
        const saved = JSON.parse(value) as Identity
        setIdentity({
          mnemonic: E.Mnemonic.orThrow(saved.mnemonic),
          relay: parseRelay(saved.relay),
        })
      })
      .catch(() => {
        setError("Uloženou identitu nelze otevřít. Obnov účet pomocí mnemonic.")
        setIdentity(null)
      })
  }, [])
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: palette.background }]}
    >
      <GlassBackdrop />
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: palette.danger }}>
          {error}
        </Text>
      )}
      {identity === undefined ? (
        <ActivityIndicator />
      ) : identity ? (
        <Hub
          identity={identity}
          forget={async () => {
            try {
              const owner = E.createAppOwner(
                E.mnemonicToOwnerSecret(E.Mnemonic.orThrow(identity.mnemonic)),
              )
              await forgetWorkerCredentials(owner.id)
              await SecureStore.deleteItemAsync(identityKey, storageOptions)
              setIdentity(null)
            } catch {
              setError("Identitu se nepodařilo odstranit ze SecureStore.")
            }
          }}
        />
      ) : (
        <Restore
          onRestore={async (value) => {
            await SecureStore.setItemAsync(
              identityKey,
              JSON.stringify(value),
              storageOptions,
            )
            setError("")
            setIdentity(value)
          }}
        />
      )}
    </SafeAreaView>
  )
}

function Restore({
  onRestore,
}: {
  onRestore: (identity: Identity) => Promise<void>
}) {
  const palette = usePalette()
  const [mnemonic, setMnemonic] = useState("")
  const [relay, setRelay] = useState(defaultRelayUrls[0] ?? "")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const restore = async () => {
    setPending(true)
    setError("")
    try {
      const phrase = E.Mnemonic.fromUnknown(
        mnemonic.trim().toLowerCase().split(/\s+/).join(" "),
      )
      if (!phrase.ok)
        throw new Error(
          "Mnemonic není platná. Použij obnovovací frázi svého desktopového účtu.",
        )
      const address = parseRelay(relay)
      await onRestore({ mnemonic: phrase.value, relay: address })
      setMnemonic("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Obnova se nezdařila.")
    } finally {
      setPending(false)
    }
  }
  const inputStyle = [
    styles.input,
    { color: palette.text, borderColor: palette.border },
  ]
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          { flexGrow: 1, justifyContent: "center" },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Glass
          style={{
            width: 80,
            height: 80,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 20,
          }}
        >
          <BrandMark size={56} />
        </Glass>
        <Text
          style={{ color: palette.accent, fontWeight: "700", letterSpacing: 3 }}
        >
          AI HUB
        </Text>
        <Text style={[styles.title, { color: palette.text }]}>
          Obnovit účet
        </Text>
        <Text style={[styles.body, { color: palette.muted }]}>
          Zadej obnovovací frázi svého Evolu účtu.
        </Text>
        <Glass style={{ padding: 22, gap: 18, marginTop: 12 }}>
          <Text
            style={{
              color: palette.text,
              fontSize: 13,
              fontWeight: "600",
              letterSpacing: 1,
            }}
          >
            OBNOVOVACÍ FRÁZE
          </Text>
          <TextInput
            accessibilityLabel="Mnemonic"
            placeholder="Obnovovací fráze"
            value={mnemonic}
            onChangeText={setMnemonic}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            textContentType="none"
            style={inputStyle}
            placeholderTextColor={palette.muted}
          />
          <Button
            label={
              advanced ? "Skrýt nastavení relaye" : "Pokročilé · Evolu relay"
            }
            onPress={() => setAdvanced(!advanced)}
          />
          {advanced && (
            <TextInput
              accessibilityLabel="Evolu relay"
              placeholder="wss://relay.example.com/"
              value={relay}
              onChangeText={setRelay}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={inputStyle}
              placeholderTextColor={palette.muted}
            />
          )}
          <Text style={{ color: palette.muted }}>
            Identita zůstává v zabezpečeném úložišti tohoto zařízení.
          </Text>
          <Button
            primary
            label={pending ? "Otevírám…" : "Obnovit účet"}
            disabled={pending || !mnemonic.trim()}
            onPress={() => {
              void restore()
            }}
          />
        </Glass>
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: palette.danger }}>
            {error}
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Hub({
  identity,
  forget,
}: {
  identity: Identity
  forget: () => Promise<void>
}) {
  const palette = usePalette()
  const [view, setView] = useState<ReplicaView>()
  const replicaRef = useRef<MobileReplica | null>(null)
  const [error, setError] = useState("")
  const [workspaceId, selectWorkspace] = useState<string>()
  const [threadId, selectThread] = useState<string>()
  useEffect(() => {
    let stopped = false,
      replica: MobileReplica | undefined,
      timer: ReturnType<typeof setTimeout> | undefined
    const start = async () => {
      replica = await openMobileReplica(
        identity.mnemonic,
        [identity.relay],
        createMemorySqliteDriver,
        lockManager,
      )
      if (stopped) {
        await replica.close()
        return
      }
      replicaRef.current = replica
      const refresh = async () => {
        try {
          if (replica!.error())
            throw new Error(
              "Evolu nemůže načíst data. Ověř relay a zkus účet znovu otevřít.",
            )
          const next = await readReplicaView(replica!)
          if (!stopped) {
            setView(next)
            setError("")
          }
        } catch {
          if (!stopped)
            setError(
              "Synchronizace se nezdařila. Ověř připojení k relay serveru.",
            )
        }
        if (!stopped)
          timer = setTimeout(() => {
            void refresh()
          }, 1500)
      }
      await refresh()
    }
    void start().catch(() => {
      if (!stopped)
        setError(
          "Evolu runtime nelze spustit. Tato verze zařízení ještě nebyla ověřena.",
        )
    })
    return () => {
      stopped = true
      replicaRef.current = null
      clearTimeout(timer)
      if (replica) void replica.close()
    }
  }, [identity])
  const workspace =
    view?.workspaces.find((item) => item.id === workspaceId) ??
    view?.workspaces[0]
  const scope =
    workspace?.id === "local" ? "local" : `workspaces/${workspace?.id}`
  const threads = view?.threads.filter((item) => item.scope === scope) ?? []
  const thread = threads.find((item) => item.id === threadId)
  const [screen, setScreen] = useState<"library" | "thread">("library")
  const [sheet, setSheet] = useState<"profile" | "workspace" | null>(null)
  const [query, setQuery] = useState("")
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const atBottom = useRef(true)
  const [showLatest, setShowLatest] = useState(false)
  const back = () => setScreen("library")
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "thread") {
        back()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [screen])
  const gesture = PanResponder.create({
    onMoveShouldSetPanResponder: (e, g) =>
      screen === "thread" &&
      e.nativeEvent.pageX - g.dx < 28 &&
      g.dx > 24 &&
      Math.abs(g.dy) < 20,
    onPanResponderRelease: (_, g) => {
      if (g.dx > 72) back()
    },
  })
  const messages =
    view?.messages.filter(
      (item) => item.threadId === thread?.id && item.scope === scope,
    ) ?? []
  const open = (id?: string) => {
    selectThread(id)
    atBottom.current = true
    setShowLatest(false)
    setScreen("thread")
  }
  const filtered = libraryRows(
    view ?? { threads: [], messages: [] },
    scope,
  ).filter((item) =>
    item.title.toLocaleLowerCase("cs").includes(query.toLocaleLowerCase("cs")),
  )
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      {...gesture.panHandlers}
    >
      <Glass
        style={[
          styles.row,
          {
            paddingHorizontal: 16,
            paddingVertical: 6,
            marginHorizontal: 16,
            marginTop: 8,
            justifyContent: "space-between",
            flexWrap: "nowrap",
          },
        ]}
      >
        {screen === "thread" ? (
          <IconButton
            label="Zpět na konverzace"
            name="chevron.left"
            fallback="‹"
            onPress={back}
          />
        ) : (
          <Text
            style={{
              color: palette.accent,
              fontWeight: "800",
              letterSpacing: 2,
            }}
          >
            AI HUB
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Vybrat workspace"
          onPress={() => setSheet("workspace")}
          style={{ flex: 1, minWidth: 0, padding: 12 }}
        >
          <Text
            numberOfLines={1}
            style={{
              textAlign: "center",
              color: palette.text,
              fontWeight: "600",
            }}
          >
            {workspace?.name ?? "Workspaces"} ⌄
          </Text>
        </Pressable>
        <IconButton
          label="Profil a nastavení"
          name="person.crop.circle"
          fallback="◎"
          onPress={() => setSheet("profile")}
        />
      </Glass>
      {!!error && (
        <Text
          accessibilityRole="alert"
          style={{
            color: palette.danger,
            paddingHorizontal: 22,
            paddingVertical: 8,
          }}
        >
          {error}
        </Text>
      )}
      {screen === "library" ? (
        <>
          <View style={{ paddingHorizontal: 22, paddingTop: 20, gap: 18 }}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: palette.text }]}
            >
              Konverzace
            </Text>
            <View
              style={[
                styles.row,
                styles.input,
                {
                  backgroundColor: palette.panel,
                  borderColor: palette.border,
                  flexWrap: "nowrap",
                },
              ]}
            >
              <Icon name="magnifyingglass" fallback="⌕" />
              <TextInput
                accessibilityLabel="Hledat konverzace"
                value={query}
                onChangeText={setQuery}
                placeholder="Hledat v konverzacích"
                placeholderTextColor={palette.muted}
                style={{
                  flex: 1,
                  color: palette.text,
                  fontSize: 16,
                  minHeight: 28,
                }}
                clearButtonMode="while-editing"
              />
            </View>
          </View>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[
              styles.content,
              { gap: 0, paddingTop: 14, paddingBottom: 96 },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {!view ? (
              <>
                <ActivityIndicator />
                <Notice
                  title="Obnovuji tvůj prostor"
                  detail="Načítám šifrovaná data z relaye…"
                />
              </>
            ) : !view.profile ? (
              <Notice
                title="Čekám na účet"
                detail="Profil zatím nedorazil z relaye. Ověř připojení, obnovovací frázi a adresu relaye v nastavení."
              />
            ) : !filtered.length ? (
              <Notice
                title={query ? "Nic jsme nenašli" : "Prostor pro nový nápad"}
                detail={
                  query
                    ? "Zkus jiný název konverzace."
                    : "Začni novou konverzaci. Tvoje historie se objeví tady."
                }
              />
            ) : (
              <>
                <Text
                  style={{
                    color: palette.muted,
                    fontSize: 12,
                    fontWeight: "600",
                    letterSpacing: 1.5,
                    marginBottom: 8,
                  }}
                >
                  VŠECHNY KONVERZACE · {filtered.length}
                </Text>
                {filtered.map((item) => {
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      onPress={() => open(item.id)}
                      style={({ pressed }) => ({
                        paddingVertical: 12,
                        paddingHorizontal: 16,
                        marginBottom: 10,
                        borderRadius: 24,
                        backgroundColor: palette.panel,
                        borderWidth: 0.5,
                        borderColor: palette.border,
                        opacity: pressed ? 0.5 : 1,
                        gap: 4,
                      })}
                    >
                      <View style={[styles.row, { flexWrap: "nowrap" }]}>
                        <Icon
                          name="bubble.left"
                          fallback="○"
                          color={palette.muted}
                        />
                        <Text
                          numberOfLines={1}
                          style={{
                            flex: 1,
                            color: palette.text,
                            fontSize: 17,
                            fontWeight: "600",
                          }}
                        >
                          {item.title || "Nová konverzace"}
                        </Text>
                        <Text style={{ color: palette.muted }}>›</Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: palette.muted,
                          marginLeft: 30,
                          lineHeight: 20,
                        }}
                      >
                        {item.preview || "Zatím bez zpráv"}
                      </Text>
                    </Pressable>
                  )
                })}
              </>
            )}
          </ScrollView>
          <Glass
            style={{
              position: "absolute",
              right: 22,
              bottom: 16,
              width: 52,
              height: 52,
              borderRadius: 26,
              borderWidth: 0.5,
              borderColor: palette.border,
              shadowColor: "#000",
              shadowOpacity: 0.12,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 4 },
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Nová konverzace"
              accessibilityState={{ disabled: !workspace }}
              disabled={!workspace}
              onPress={() => open()}
              style={({ pressed }) => ({
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
                opacity: !workspace || pressed ? 0.5 : 1,
              })}
            >
              <Icon
                name="square.and.pencil"
                fallback="✎"
                color={palette.accent}
              />
            </Pressable>
          </Glass>
        </>
      ) : (
        <>
          <View
            style={{ paddingHorizontal: 22, paddingTop: 12, paddingBottom: 14 }}
          >
            <Text
              accessibilityRole="header"
              numberOfLines={2}
              style={[styles.heading, { color: palette.text, fontSize: 22 }]}
            >
              {thread?.title || "Nová konverzace"}
            </Text>
          </View>
          <ScrollView
            style={{ flex: 1 }}
            key={threadId ?? "new"}
            ref={scroll}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={100}
            onScroll={(e) => {
              const n = e.nativeEvent
              atBottom.current =
                n.contentSize.height -
                  n.layoutMeasurement.height -
                  n.contentOffset.y <
                90
              setShowLatest(!atBottom.current)
            }}
            onContentSizeChange={() => {
              if (atBottom.current)
                scroll.current?.scrollToEnd({ animated: false })
            }}
            contentContainerStyle={[styles.content, { paddingBottom: 30 }]}
          >
            {!messages.length && (
              <Notice
                title="Co dnes vytvoříme?"
                detail="Napiš nápad, polož otázku nebo navazuj na práci ve svém projektu."
              />
            )}
            {messages.map((item) => (
              <View
                key={item.id}
                style={{
                  gap: 10,
                  paddingVertical: 12,
                  paddingHorizontal: item.role === "user" ? 16 : 0,
                  borderRadius: 22,
                  backgroundColor:
                    item.role === "user" ? palette.panel : undefined,
                }}
              >
                <Text
                  style={{
                    color:
                      item.role === "user" ? palette.muted : palette.accent,
                    fontSize: 12,
                    fontWeight: "700",
                    letterSpacing: 1,
                  }}
                >
                  {item.role === "user"
                    ? "TY"
                    : item.role === "assistant"
                      ? "AI HUB"
                      : item.role.toUpperCase()}
                </Text>
                <Markdown text={item.text} />
              </View>
            ))}
          </ScrollView>
          {showLatest && (
            <Button
              label="↓ Nejnovější zprávy"
              onPress={() => {
                atBottom.current = true
                setShowLatest(false)
                scroll.current?.scrollToEnd({ animated: true })
              }}
            />
          )}
        </>
      )}
      {workspace && replicaRef.current && (
        <NativeWorker
          key={workspace.id}
          replica={replicaRef.current}
          workspaceId={workspace.id}
          threadId={threadId}
          visible={screen === "thread"}
          onThread={(id) => {
            selectThread(id)
            setScreen("thread")
          }}
        />
      )}
      <Sheet
        title="Workspaces"
        visible={sheet === "workspace"}
        close={() => setSheet(null)}
      >
        {view?.workspaces.map((item) => (
          <Button
            key={item.id}
            label={`${item.name}${item.kind === "shared" ? " · sdílený" : ""}`}
            selected={item.id === workspace?.id}
            onPress={() => {
              selectWorkspace(item.id)
              selectThread(undefined)
              setScreen("library")
              setSheet(null)
            }}
          />
        ))}
        {!view?.workspaces.length && <Notice title="Načítám workspaces…" />}
      </Sheet>
      <Sheet
        title="Profil a nastavení"
        visible={sheet === "profile"}
        close={() => setSheet(null)}
      >
        <Text style={[styles.title, { color: palette.text }]}>
          {view?.profile?.nickname ?? "AI Hub"}
        </Text>
        <Text style={{ color: palette.muted }}>
          {view?.profile?.firstName} {view?.profile?.lastName}
        </Text>
        <Text style={[styles.heading, { color: palette.text }]}>
          Synchronizace Evolu
        </Text>
        <Text selectable style={{ color: palette.muted }}>
          {identity.relay}
        </Text>
        <Text style={[styles.body, { color: palette.muted }]}>
          Identita je bezpečně uložená v tomto zařízení. Historie se načítá z
          relaye při spuštění. Trvalý offline archiv, přílohy a editace
          workspace zatím nejsou dostupné.
        </Text>
        {!!view?.workers.length && (
          <Text style={{ color: palette.muted }}>
            Workery účtu: {view.workers.map((w) => w.name).join(", ")}
          </Text>
        )}
        <Button
          label="Odhlásit zařízení"
          onPress={() =>
            Alert.alert(
              "Odhlásit toto zařízení?",
              "Odstraní místní identitu a připojení workeru. Pro návrat budeš potřebovat obnovovací frázi.",
              [
                { text: "Zrušit", style: "cancel" },
                {
                  text: "Odhlásit",
                  style: "destructive",
                  onPress: () => {
                    void forget()
                  },
                },
              ],
            )
          }
        />
      </Sheet>
    </KeyboardAvoidingView>
  )
}
