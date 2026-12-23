import { HighlightStyle, LanguageDescription, syntaxHighlighting, type LanguageSupport } from "@codemirror/language"
import { languages } from "@codemirror/language-data"
import { EditorView } from "@codemirror/view"
import { tags as t } from "@lezer/highlight"

/** Colours of VS Code's Light+ and Dark+, the same as code blocks in the chat. */
const pair = (light: string, dark: string) => `light-dark(${light}, ${dark})`
export const highlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool, t.atom], color: pair("#0000ff", "#569cd6") },
  { tag: [t.controlKeyword], color: pair("#af00db", "#c586c0") },
  { tag: [t.string, t.special(t.string), t.character], color: pair("#a31515", "#ce9178") },
  { tag: [t.regexp, t.escape], color: pair("#811f3f", "#d16969") },
  { tag: [t.number, t.integer, t.float, t.unit], color: pair("#098658", "#b5cea8") },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: pair("#008000", "#6a9955"), fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: pair("#795e26", "#dcdcaa") },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: pair("#267f99", "#4ec9b0") },
  { tag: [t.variableName, t.propertyName, t.attributeName, t.labelName], color: pair("#001080", "#9cdcfe") },
  { tag: [t.constant(t.variableName), t.constant(t.propertyName), t.standard(t.variableName)], color: pair("#0070c1", "#4fc1ff") },
  { tag: [t.tagName, t.angleBracket], color: pair("#800000", "#569cd6") },
  { tag: [t.heading], color: pair("#0000ff", "#569cd6"), fontWeight: "600" },
  { tag: [t.link, t.url], color: pair("#0000ff", "#3794ff"), textDecoration: "underline" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "600" },
  { tag: [t.invalid], color: pair("#cd3131", "#f44747") },
  { tag: [t.meta, t.processingInstruction], color: pair("#795e26", "#c586c0") }
])

/** The editor follows the app's palette instead of a theme of its own. */
export const appTheme = EditorView.theme({
  // Hunk mode (unified diff against git): added lines green, removed ones red, like VS Code.
  "&.cm-merge-b .cm-changedLine": { backgroundColor: "light-dark(#2ea04318, #2ea04322)" },
  "&.cm-merge-b .cm-changedText": { background: "light-dark(#2ea04340, #2ea04348)" },
  ".cm-deletedChunk": { backgroundColor: "light-dark(#f8514918, #f8514920)", paddingLeft: "0" },
  "&.cm-merge-b .cm-deletedText, .cm-deletedChunk .cm-deletedText": { background: "light-dark(#f8514940, #f8514948)" },
  ".cm-deletedChunk .cm-deletedLine": { opacity: "0.85" },
  ".cm-changeGutter": { width: "3px", paddingLeft: "0" },
  "&.cm-merge-b .cm-changedLineGutter": { background: "var(--green)" },
  ".cm-deletedLineGutter": { background: "var(--red)" },
  "&": { height: "100%", color: "var(--fg)", backgroundColor: "var(--card)", fontSize: "13px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.55" },
  ".cm-content": { caretColor: "var(--fg)", padding: "6px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--fg)" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "light-dark(#add6ff, #264f78) !important" },
  ".cm-activeLine": { backgroundColor: "var(--hover)" },
  ".cm-gutters": { backgroundColor: "var(--card)", color: "var(--icon-muted)", border: "none" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--soft)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--raised)", border: "none", color: "var(--muted)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "var(--selected)", outline: "1px solid var(--input)" },
  ".cm-searchMatch": { backgroundColor: "light-dark(#ffe08a80, #623315aa)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "light-dark(#f8c94180, #a35a0daa)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selected)" },
  ".cm-panels": { backgroundColor: "var(--sidebar)", color: "var(--fg)", borderColor: "var(--border)" },
  ".cm-panels input, .cm-panels button": { fontFamily: "var(--font-sans)", fontSize: "12px" },
  ".cm-tooltip": { backgroundColor: "var(--pop)", color: "var(--fg)", border: "1px solid var(--input)", borderRadius: "4px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--selected)", color: "var(--fg)" },
  ".cm-tooltip-hover, .cm-lsp-signature-tooltip": { maxWidth: "min(560px, 90vw)", maxHeight: "320px", overflow: "auto", fontSize: "12.5px" },
  ".cm-lsp-documentation": { fontFamily: "var(--font-sans)", lineHeight: "1.5" },
  ".cm-lsp-documentation pre, .cm-lsp-documentation code": { fontFamily: "var(--font-mono)", fontSize: "12px" },
  ".cm-lsp-documentation pre": { backgroundColor: "var(--code-bg)", padding: "6px 8px", borderRadius: "3px", overflow: "auto" },
  ".cm-diagnostic": { fontFamily: "var(--font-sans)", fontSize: "12.5px" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--red)" },
  ".cm-diagnostic-warning": { borderLeftColor: "var(--amber)" },
  ".cm-diagnostic-info, .cm-diagnostic-hint": { borderLeftColor: "var(--indigo)" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--red)", textDecorationSkipInk: "none", textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: "underline wavy var(--amber)", textDecorationSkipInk: "none", textUnderlineOffset: "3px" },
  ".cm-lintRange-info, .cm-lintRange-hint": { backgroundImage: "none", textDecoration: "underline dotted var(--indigo)", textUnderlineOffset: "3px" },
  ".cm-lint-marker-error": { content: "none" },
  ".cm-lsp-reference-panel": { fontFamily: "var(--font-mono)", fontSize: "12px", maxHeight: "220px", overflow: "auto" },
  ".cm-lsp-reference-panel li[aria-selected]": { backgroundColor: "var(--selected)" },
  ".cm-definition-link": { cursor: "pointer", textDecoration: "underline", textUnderlineOffset: "3px", color: "light-dark(#0000ff, #3794ff) !important" },
  ".cm-definition-link *": { color: "inherit !important" },
  // Everything that reacts to a click shows it.
  ".cm-tooltip-autocomplete > ul > li, .cm-lsp-reference-panel li, .cm-foldGutter .cm-gutterElement, .cm-foldPlaceholder, .cm-lint-marker, .cm-diagnosticAction, .cm-lsp-documentation a, .cm-panel button, .cm-panel label, .cm-button": { cursor: "pointer" },
  ".cm-tooltip-hover": { cursor: "auto" }
})
export const highlighting = syntaxHighlighting(highlightStyle)

const loaded = new Map<string, Promise<LanguageSupport | undefined>>()
/** Grammar for a file, by its name; loaded on first use so the app bundle stays small. */
export const languageFor = (path: string): Promise<LanguageSupport | undefined> => {
  const description = LanguageDescription.matchFilename(languages, path.split("/").at(-1) ?? path)
  if (!description) return Promise.resolve(undefined)
  let pending = loaded.get(description.name)
  if (!pending) {
    pending = description.load().catch(() => undefined)
    loaded.set(description.name, pending)
  }
  return pending
}
