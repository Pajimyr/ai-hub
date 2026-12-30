import { Linking, ScrollView, Text, View } from "react-native"
import { styles, usePalette } from "./ui"

/** Selectable native text; fenced code scrolls independently without squeezing the conversation. */
export function Markdown({ text }: { text: string }) {
  const p = usePalette()
  const inline = (value: string) =>
    value
      .split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g)
      .map((part, i) => {
        const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part)
        return link ? (
          <Text
            key={i}
            accessibilityRole="link"
            style={{ color: p.accent }}
            onPress={() => {
              void Linking.openURL(link[2]!).catch(() => {})
            }}
          >
            {link[1]}
          </Text>
        ) : (
          <Text
            key={i}
            style={
              part.startsWith("**")
                ? { fontWeight: "700" }
                : part.startsWith("`")
                  ? { fontFamily: "monospace", backgroundColor: p.panel }
                  : undefined
            }
          >
            {part.startsWith("**")
              ? part.slice(2, -2)
              : part.startsWith("`")
                ? part.slice(1, -1)
                : part}
          </Text>
        )
      })
  return (
    <View style={{ gap: 12 }}>
      {text
        .split(/(```[\s\S]*?(?:```|$))/g)
        .filter(Boolean)
        .map((block, i) => {
          if (block.startsWith("```")) {
            const code = block.slice(3).replace(/```$/, "")
            const newline = code.indexOf("\n")
            return (
              <View
                key={i}
                style={{
                  backgroundColor: p.panel,
                  borderRadius: 14,
                  padding: 14,
                  gap: 10,
                }}
              >
                <Text style={{ color: p.muted, fontSize: 12 }}>
                  {newline >= 0 ? code.slice(0, newline) || "Kód" : "Kód"}
                </Text>
                <ScrollView horizontal>
                  <Text
                    selectable
                    style={{
                      color: p.text,
                      fontFamily: "monospace",
                      fontSize: 14,
                      lineHeight: 22,
                    }}
                  >
                    {newline >= 0 ? code.slice(newline + 1) : code}
                  </Text>
                </ScrollView>
              </View>
            )
          }
          return (
            <View key={i} style={{ gap: 6 }}>
              {block
                .trim()
                .split("\n")
                .map((line, j) => {
                  const heading = /^(#{1,6})\s+/.exec(line)
                  const quote = line.startsWith("> ")
                  return (
                    <Text
                      selectable
                      key={j}
                      style={[
                        styles.body,
                        {
                          color: quote ? p.muted : p.text,
                          fontSize: heading ? 22 : 16,
                          fontWeight: heading ? "700" : "400",
                          lineHeight: heading ? 29 : 25,
                          paddingLeft: quote ? 12 : 0,
                        },
                      ]}
                    >
                      {inline(
                        line
                          .replace(/^#{1,6}\s+|^> /, "")
                          .replace(/^[-*] /, "• "),
                      )}
                    </Text>
                  )
                })}
            </View>
          )
        })}
    </View>
  )
}
