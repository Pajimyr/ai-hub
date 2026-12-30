import { SymbolView } from "expo-symbols"
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect"
import { useEffect, useState, type ReactNode } from "react"
import {
  AccessibilityInfo,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type StyleProp,
  type ViewStyle,
} from "react-native"

export function usePalette() {
  const dark = useColorScheme() === "dark"
  return dark
    ? {
        dark,
        background: "#101323",
        panel: "rgba(36, 42, 65, 0.72)",
        text: "#f6f5fa",
        muted: "#a3a0af",
        accent: "#b6a1ed",
        border: "#33313d",
        danger: "#ffb5ad",
      }
    : {
        dark,
        background: "#edf0fa",
        panel: "rgba(255, 255, 255, 0.65)",
        text: "#1d1830",
        muted: "#615a74",
        accent: "#5435aa",
        border: "#ded7ed",
        danger: "#92221d",
      }
}

export function Glass({
  children,
  style,
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const palette = usePalette()
  const [reduceTransparency, setReduceTransparency] = useState(true)
  useEffect(() => {
    if (Platform.OS !== "ios") return
    let mounted = true
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((value) => {
        if (mounted) setReduceTransparency(value)
      })
      .catch(() => {})
    const sub = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduceTransparency,
    )
    return () => {
      mounted = false
      sub.remove()
    }
  }, [])

  if (
    Platform.OS === "ios" &&
    !reduceTransparency &&
    isLiquidGlassAvailable() &&
    isGlassEffectAPIAvailable()
  ) {
    return (
      <GlassView
        style={[styles.glassSurface, style]}
        glassEffectStyle="regular"
        colorScheme={palette.dark ? "dark" : "light"}
        tintColor={palette.dark ? "#9ba9e51a" : "#ffffff30"}
      >
        {children}
      </GlassView>
    )
  }
  return (
    <View
      style={[
        styles.glassSurface,
        style,
        {
          backgroundColor:
            reduceTransparency && Platform.OS === "ios"
              ? palette.dark
                ? "#242a41"
                : "#ffffff"
              : palette.panel,
        },
      ]}
    >
      {children}
    </View>
  )
}

export function GlassBackdrop() {
  const p = usePalette()
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
    >
      <View
        style={{
          position: "absolute",
          width: 360,
          height: 460,
          borderRadius: 180,
          top: -190,
          right: -120,
          backgroundColor: p.dark ? "#343058" : "#d8d1f4",
          transform: [{ rotate: "-25deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          width: 330,
          height: 430,
          borderRadius: 180,
          bottom: -180,
          left: -160,
          backgroundColor: p.dark ? "#16394b" : "#c7e9ed",
          transform: [{ rotate: "35deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          width: 180,
          height: 180,
          borderRadius: 90,
          top: "42%",
          right: -130,
          backgroundColor: p.dark ? "#32345b" : "#e2ddfa",
        }}
      />
    </View>
  )
}

export function Button({
  label,
  onPress,
  disabled,
  selected,
  primary,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  primary?: boolean
  selected?: boolean
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: primary
            ? palette.accent
            : selected
              ? palette.panel
              : undefined,
          borderColor: selected ? palette.accent : palette.border,
          opacity: disabled || pressed ? 0.53 : 1,
        },
      ]}
    >
      <Text
        numberOfLines={2}
        style={{
          color: primary ? palette.background : palette.accent,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export const styles = StyleSheet.create({
  glassSurface: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.36)",
    borderRadius: 28,
    shadowColor: "#25346b",
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  screen: { flex: 1 },
  content: { padding: 22, gap: 16 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  panel: {
    padding: 14,
    gap: 9,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  glass: {
    borderRadius: 22,
    padding: 10,
    gap: 8,
    marginHorizontal: 10,
    marginVertical: 5,
  },
  button: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    alignItems: "center",
  },
  input: {
    padding: 12,
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 22,
    fontSize: 16,
  },
  title: { fontSize: 34, fontWeight: "700" },
  heading: { fontSize: 17, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
})

export function Icon({
  name,
  fallback,
  color,
}: {
  name: React.ComponentProps<typeof SymbolView>["name"]
  fallback: string
  color?: string
}) {
  const p = usePalette()
  return Platform.OS === "ios" ? (
    <SymbolView
      name={name}
      tintColor={color ?? p.text}
      style={{ width: 22, height: 22 }}
    />
  ) : (
    <Text style={{ color: color ?? p.text, fontSize: 22 }}>{fallback}</Text>
  )
}
export function IconButton({
  label,
  name,
  fallback,
  onPress,
}: {
  label: string
  name: React.ComponentProps<typeof SymbolView>["name"]
  fallback: string
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 44,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.5 : 1,
      })}
    >
      <Icon name={name} fallback={fallback} />
    </Pressable>
  )
}
export function Sheet({
  title,
  visible,
  close,
  children,
}: {
  title: string
  visible: boolean
  close: () => void
  children: ReactNode
}) {
  const p = usePalette()
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <View style={{ flex: 1, backgroundColor: p.background, paddingTop: 16 }}>
        <GlassBackdrop />
        <View
          style={[
            styles.row,
            { paddingHorizontal: 22, justifyContent: "space-between" },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[styles.heading, { color: p.text }]}
          >
            {title}
          </Text>
          <IconButton
            label="Zavřít"
            name="xmark"
            fallback="×"
            onPress={close}
          />
        </View>
        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[styles.content, { paddingBottom: 44 }]}
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  )
}
export function Notice({ title, detail }: { title: string; detail?: string }) {
  const p = usePalette()
  return (
    <View style={{ paddingVertical: 36, gap: 10 }}>
      <Text style={[styles.heading, { color: p.text }]}>{title}</Text>
      {detail && (
        <Text style={[styles.body, { color: p.muted }]}>{detail}</Text>
      )}
    </View>
  )
}

/** Static frame of the user's original desktop mascot; avoids animation at rest. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <Image
      source={require("../assets/duch.png")}
      accessibilityIgnoresInvertColors
      style={{ width: size, height: size, resizeMode: "contain" }}
    />
  )
}
