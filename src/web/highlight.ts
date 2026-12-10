// VS Code's own grammars and themes, loaded synchronously so streaming text never flickers.
import { createHighlighterCoreSync } from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"
import c from "shiki/langs/c.mjs"
import cpp from "shiki/langs/cpp.mjs"
import csharp from "shiki/langs/csharp.mjs"
import css from "shiki/langs/css.mjs"
import docker from "shiki/langs/docker.mjs"
import go from "shiki/langs/go.mjs"
import html from "shiki/langs/html.mjs"
import java from "shiki/langs/java.mjs"
import javascript from "shiki/langs/javascript.mjs"
import json from "shiki/langs/json.mjs"
import jsx from "shiki/langs/jsx.mjs"
import kotlin from "shiki/langs/kotlin.mjs"
import markdown from "shiki/langs/markdown.mjs"
import php from "shiki/langs/php.mjs"
import python from "shiki/langs/python.mjs"
import ruby from "shiki/langs/ruby.mjs"
import rust from "shiki/langs/rust.mjs"
import shellscript from "shiki/langs/shellscript.mjs"
import sql from "shiki/langs/sql.mjs"
import swift from "shiki/langs/swift.mjs"
import toml from "shiki/langs/toml.mjs"
import tsx from "shiki/langs/tsx.mjs"
import typescript from "shiki/langs/typescript.mjs"
import xml from "shiki/langs/xml.mjs"
import yaml from "shiki/langs/yaml.mjs"
import darkPlus from "shiki/themes/dark-plus.mjs"
import lightPlus from "shiki/themes/light-plus.mjs"

const highlighter = createHighlighterCoreSync({
  themes: [lightPlus, darkPlus],
  langs: [c, cpp, csharp, css, docker, go, html, java, javascript, json, jsx, kotlin, markdown, php, python, ruby, rust, shellscript, sql, swift, toml, tsx, typescript, xml, yaml],
  engine: createJavaScriptRegexEngine({ forgiving: true })
})

const known = new Set(highlighter.getLoadedLanguages())

/** Larger blocks stay plain so that streaming them remains responsive. */
const LIMIT = 30_000

/**
 * These grammars leave names behind a dot in the default colour. VS Code colours them with
 * semantic tokens from a language server, which is approximated here.
 */
const MEMBER_LANGUAGES = new Set(["python", "py", "kotlin", "kt", "ruby", "rb", "rust", "rs", "swift"])
const DEFAULT_DARK = "#D4D4D4"
const PROPERTY = { light: "#001080", dark: "#9CDCFE" }
const FUNCTION = { light: "#795E26", dark: "#DCDCAA" }

export interface CodeToken {
  readonly offset: number
  readonly content: string
  readonly light: string | undefined
  readonly dark: string | undefined
}

const colourMembers = (tokens: ReadonlyArray<CodeToken>): ReadonlyArray<CodeToken> => {
  const line = tokens.map((token) => token.content).join("")
  // A single dot only, so that ranges such as `0..end` stay untouched.
  const members = [...line.matchAll(/(?<=(?<!\.)\.)[A-Za-z_]\w*/g)]
  let start = 0
  return tokens.flatMap((token) => {
    const from = start
    const to = (start += token.content.length)
    if (token.dark?.toUpperCase() !== DEFAULT_DARK) return [token]
    const pieces: Array<CodeToken> = []
    let done = from
    const push = (end: number, colour: { light: string | undefined; dark: string | undefined }) => {
      if (end > done) pieces.push({ offset: token.offset + done - from, content: line.slice(done, end), light: colour.light, dark: colour.dark })
      done = end
    }
    for (const member of members) {
      const end = member.index + member[0].length
      if (member.index < from || end > to) continue
      push(member.index, token)
      push(end, line[end] === "(" ? FUNCTION : PROPERTY)
    }
    push(to, token)
    return pieces
  })
}

/** Coloured lines of a code block, or nothing when it should be shown as plain text. */
export const highlight = (code: string, language: string): ReadonlyArray<ReadonlyArray<CodeToken>> | undefined => {
  if (!known.has(language) || code.length > LIMIT) return undefined
  const lines = highlighter.codeToTokensWithThemes(code, { lang: language, themes: { light: "light-plus", dark: "dark-plus" } })
  return lines.map((tokens) => {
    const plain = tokens.map((token) => ({ offset: token.offset, content: token.content, light: token.variants.light?.color, dark: token.variants.dark?.color }))
    return MEMBER_LANGUAGES.has(language) ? colourMembers(plain) : plain
  })
}
