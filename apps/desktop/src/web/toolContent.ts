/** Turns the raw input and output of a tool call into labelled, highlightable blocks. */
import type { ToolPart } from "../shared/schema.ts"

export interface Block {
  readonly label?: string
  readonly code: string
  /** Missing for plain text, whose lines are only tinted by their meaning. */
  readonly language?: string
  /** Line numbers taken off a file listing. */
  readonly numbers?: ReadonlyArray<string>
}

export const isShell = (name: string) => /^(bash|shell|příkaz)/i.test(name)

const extensions: Record<string, string> = {
  c: "c", h: "c", cpp: "cpp", cs: "csharp", css: "css", go: "go", html: "html", java: "java", js: "javascript", cjs: "javascript",
  mjs: "javascript", json: "json", jsx: "jsx", kt: "kotlin", md: "markdown", php: "php", py: "python", rb: "ruby", rs: "rust",
  sh: "shellscript", sql: "sql", swift: "swift", toml: "toml", ts: "typescript", tsx: "tsx", xml: "xml", yml: "yaml", yaml: "yaml"
}

const languageOf = (path: string) => extensions[path.trim().split(".").at(-1)?.toLowerCase() ?? ""]

/** Puts each chained step of a one-line command on its own line, leaving quoted text alone. */
export const formatCommand = (command: string): string => {
  if (command.includes("\n")) return command
  let quote = ""
  let depth = 0
  let from = 0
  const steps: Array<string> = []
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!
    if (char === "\\" && quote !== "'") at++
    else if (quote) quote = char === quote ? "" : quote
    else if (char === '"' || char === "'" || char === "`") quote = char
    else if (char === "(" || char === "{") depth++
    else if (char === ")" || char === "}") depth = Math.max(0, depth - 1)
    else if (depth === 0) {
      const pair = command.slice(at, at + 2)
      const length = pair === "&&" || pair === "||" ? 2 : char === ";" && command[at + 1] !== ";" && command[at - 1] !== ";" ? 1 : 0
      if (!length || /^\s*(do|then)\b/.test(command.slice(at + length))) continue
      steps.push(command.slice(from, at + length).trim())
      from = at + length
      at += length - 1
    }
  }
  steps.push(command.slice(from).trim())
  return steps.filter(Boolean).join("\n")
}

const asJson = (text: string): string | undefined => {
  if (!/^\s*[[{]/.test(text)) return undefined
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return undefined
  }
}

/** The language of the file a step prints, when it is one of `cat`, `head`, `tail` or `sed` on a single kind of file. */
const printedLanguage = (step: string) => {
  const read = step.match(/^\s*(?:cat|head|tail|sed)\b[^|;&>\n]*/)?.[0]
  const found = new Set(read?.split(/\s+/).map(languageOf).filter(Boolean))
  return found.size === 1 ? [...found][0] : undefined
}

/** The printed language of each stretch of a command between its `echo` separators. */
const commandLanguages = (command: string): ReadonlyArray<string | undefined> =>
  formatCommand(command)
    .split(/^\s*echo\s+["']?(?:---|===).*$/m)
    .map((group) => printedLanguage(group.replace(/^\s+/, "")))

const plainBlock = (code: string, label?: string, printed?: string): Block => {
  const json = asJson(code)
  const language = json ? "json" : /^diff --git /m.test(code) ? undefined : (label && languageOf(label)) || printed
  return { code: json ?? code, ...(language ? { language } : {}), ...(label ? { label } : {}) }
}

/** `echo "--- name ---"` separators, which agents use between steps, become headings. */
const sections = (output: string, languages: ReadonlyArray<string | undefined>): ReadonlyArray<Block> => {
  const parts = output.split(/^(?:-{3}|={3}) (.+?) (?:-{3}|={3})[ \t]*$/m)
  const blocks: Array<Block> = []
  for (let at = 0; at < parts.length; at += 2) {
    const body = parts[at]!.replace(/^\n+|\n+$/g, "")
    const label = at ? parts[at - 1] : undefined
    if (body || label) blocks.push(plainBlock(body, label, languages[at / 2]))
  }
  return blocks
}

export const outputBlocks = (tool: ToolPart): ReadonlyArray<Block> => {
  const output = tool.output ?? ""
  if (!output) return []
  const language = /^read/i.test(tool.name) ? languageOf(tool.summary) : undefined
  if (!language) return sections(output, isShell(tool.name) ? commandLanguages(tool.detail || tool.summary) : [])
  const rows = output.split("\n").map((row) => row.match(/^(\s*\d+)(?:\t|→)(.*)$/))
  const listed = rows.findIndex((row) => !row)
  const end = listed < 0 ? rows.length : listed
  if (end === 0) return [{ code: output, language }]
  return [
    { code: rows.slice(0, end).map((row) => row![2]).join("\n"), language, numbers: rows.slice(0, end).map((row) => row![1]!.trim()) },
    ...(end < rows.length ? [plainBlock(output.split("\n").slice(end).join("\n"))] : [])
  ]
}

export const inputBlocks = (tool: ToolPart): ReadonlyArray<Block> => {
  const input = tool.detail || tool.summary
  if (!input) return []
  if (isShell(tool.name)) return [{ code: formatCommand(input), language: "shellscript" }]
  const [path = "", ...rest] = input.split("\n\n")
  const body = rest.join("\n\n")
  if (tool.name === "Edit" && body) return [{ label: path, code: body }]
  if (tool.name === "Write" && body) {
    const language = languageOf(path)
    return [{ label: path, code: body, ...(language ? { language } : {}) }]
  }
  if (tool.name === "ExitPlanMode") return [{ code: input, language: "markdown" }]
  return [plainBlock(input)]
}

/** What a plain output line says: an added or removed line, a failure, a changed file. */
export const toneOf = (line: string): string | undefined => {
  if (/^\+(?!\+\+)|^\s?(A|\?\?) /.test(line)) return "add"
  if (/^-(?!--)|^\s?D /.test(line)) return "remove"
  if (/^@@|^\s?[MR]{1,2} /.test(line)) return "change"
  if (/\b(error|failed|failure|fatal|exception|traceback)\b|✗|✖/i.test(line)) return "remove"
  if (/\bwarn(ing)?\b/i.test(line)) return "change"
  if (/✓|✔|\b(passed|success(ful(ly)?)?)\b/i.test(line)) return "add"
  return undefined
}
