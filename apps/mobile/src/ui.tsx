import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect"
import { useEffect, useState, type ReactNode } from "react"
import {
  AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, useColorScheme,
  type StyleProp, type ViewStyle,
} from "react-native"

export function usePalette() {
  const dark = useColorScheme() === "dark"
  return dark
    ? { dark, background: "#111119", panel: "#20202d", text: "#faf9ff", muted: "#b8b5c8", accent: "#c5b3ff", border: "#3d3b4d", danger: "#ffb5ad" }
    : { dark, background: "#f6f4fb", panel: "#ffffff", text: "#1d1830", muted: "#615a74", accent: "#5435aa", border: "#ded7ed", danger: "#92221d" }
}

export function Glass({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const palette = usePalette()
  const [reduceTransparency, setReduceTransparency] = useState(true)
  useEffect(() => {
    if (Platform.OS !== "ios") return
    let mounted = true
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => {
      if (mounted) setReduceTransparency(value)
    }).catch(() => {})
    const sub = AccessibilityInfo.addEventListener("reduceTransparencyChanged", setReduceTransparency)
    return () => { mounted = false; sub.remove() }
  }, [])

  if (Platform.OS === "ios" && !reduceTransparency && isLiquidGlassAvailable() && isGlassEffectAPIAvailable()) {
    return <GlassView style={style} glassEffectStyle="regular">{children}</GlassView>
  }
  return <View style={[style, { backgroundColor: palette.panel }]}>{children}</View>
}

export function Button({ label, onPress, disabled, selected }: {
  label: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}) {
  const palette = usePalette()
  return <Pressable
    accessibilityRole="button"
    accessibilityState={{ disabled, selected }}
    onPress={onPress}
    disabled={disabled}
    style={({ pressed }) => [styles.button, {
      backgroundColor: selected ? palette.panel : undefined,
      borderColor: selected ? palette.accent : palette.border,
      opacity: disabled || pressed ? 0.53 : 1,
    }]}
  >
    <Text style={{ color: palette.accent, fontWeight: "600" }}>{label}</Text>
  </Pressable>
}

export const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 18, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  panel: { padding: 14, gap: 9, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  glass: { borderRadius: 22, padding: 10, gap: 8, marginHorizontal: 10, marginVertical: 5 },
  button: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, justifyContent: "center" },
  input: { padding: 12, minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, fontSize: 16 },
  title: { fontSize: 25, fontWeight: "700" },
  heading: { fontSize: 17, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
})
