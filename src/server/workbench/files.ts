import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { readFile, rename, stat, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { CONFLICT, languageOf, type WorkbenchFile, type WorkbenchMatch } from "../../shared/workbench.ts"
import { workerDirectory } from "../workspaces/files.ts"

/** Larger files are not loaded into the editor; agents work with them through tools. */
const MAX_EDIT = 2 * 1024 * 1024
const FILE_LIST_TTL = 20_000
const MAX_FILES = 200_000

export class WorkbenchError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** The canonical path inside one of `roots`; symlinks cannot lead out of them. */
export const within = (roots: readonly string[], root: string, path = ".") => {
  try {
    return workerDirectory(isAbsolute(path) ? path : resolve(root, path), roots)
  } catch {
    throw new WorkbenchError(403, "K tomuto souboru worker nemá přístup")
  }
}

export const versionOf = (content: Buffer) => createHash("sha256").update(content).digest("hex").slice(0, 24)

const isBinary = (content: Buffer) => content.subarray(0, 8000).includes(0)

export async function readWorkbenchFile(roots: readonly string[], root: string, path: string): Promise<WorkbenchFile> {
  const target = within(roots, root, path)
  const info = await stat(target).catch(() => undefined)
  if (!info) throw new WorkbenchError(404, "Soubor neexistuje")
  if (info.isDirectory()) throw new WorkbenchError(400, "Je to složka, ne soubor")
  const base = { path: target, size: info.size, language: languageOf(target) }
  if (info.size > MAX_EDIT) return { ...base, content: "", version: null, unreadable: "large" }
  const content = await readFile(target)
  if (isBinary(content)) return { ...base, content: "", version: versionOf(content), unreadable: "binary" }
  return { ...base, content: content.toString("utf8"), version: versionOf(content) }
}

/** Refuses to overwrite a change the editor has not seen, e.g. one the agent made meanwhile. */
export async function writeWorkbenchFile(roots: readonly string[], root: string, path: string, content: string, version: string | null) {
  const target = within(roots, root, path)
  const current = await readFile(target).catch(() => undefined)
  if ((current ? versionOf(current) : null) !== version) throw new WorkbenchError(409, CONFLICT)
  const info = current ? await stat(target) : undefined
  const data = Buffer.from(content, "utf8")
  if (data.length > MAX_EDIT) throw new WorkbenchError(413, "Soubor je pro editor příliš velký")
  // Written next to the file and renamed over it, so a crash never leaves half a file.
  const temporary = join(dirname(target), `.${target.split(sep).at(-1)}.ai-hub-${process.pid}-${Date.now()}`)
  await writeFile(temporary, data, { mode: info?.mode ?? 0o644 })
  await rename(temporary, target)
  return { path: target, version: versionOf(data) }
}

/** Runs ripgrep and hands its output line by line; stops it once `take` says enough. */
const ripgrep = (args: string[], cwd: string, take: (line: string) => boolean) =>
  new Promise<boolean>((done, fail) => {
    const child = spawn("rg", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    let rest = ""
    let stopped = false
    let errors = ""
    const timer = setTimeout(() => { stopped = true; child.kill() }, 15_000)
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      if (stopped) return
      const lines = (rest + chunk).split("\n")
      rest = lines.pop() ?? ""
      for (const line of lines) if (line && !take(line)) { stopped = true; child.kill(); return }
    })
    child.stderr.on("data", (chunk: Buffer) => { errors += chunk.toString() })
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      fail(new WorkbenchError(501, error.code === "ENOENT" ? "Na workeru chybí ripgrep (rg)" : error.message))
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (!stopped && rest) take(rest)
      // 1 means no match; 2 with output is a partly unreadable tree, which still has results.
      if (!stopped && code === 2 && errors && !rest) return fail(new WorkbenchError(400, errors.trim().split("\n")[0]!))
      done(stopped)
    })
  })

const listings = new Map<string, { at: number; files: Promise<string[]> }>()

/** All files under `root` that git would not ignore; cached briefly because typing asks repeatedly. */
const listFiles = (root: string) => {
  const cached = listings.get(root)
  if (cached && Date.now() - cached.at < FILE_LIST_TTL) return cached.files
  const files: string[] = []
  const pending = ripgrep(["--files", "--hidden", "--glob", "!.git/"], root, (line) => {
    files.push(line)
    return files.length < MAX_FILES
  }).then(() => files.toSorted())
  pending.catch(() => listings.delete(root))
  listings.set(root, { at: Date.now(), files: pending })
  for (const [key, value] of listings) if (Date.now() - value.at > FILE_LIST_TTL) listings.delete(key)
  return pending
}

/** Subsequence match; lower is better. File-name hits beat directory hits, contiguous beats scattered. */
export const fuzzyScore = (path: string, query: string): number | undefined => {
  const haystack = path.toLowerCase()
  const needle = query.toLowerCase().replace(/\s+/g, "")
  if (!needle) return 0
  const name = haystack.slice(haystack.lastIndexOf("/") + 1)
  if (name.includes(needle)) return name.indexOf(needle) + (name === needle ? -100 : 0)
  let at = -1
  let gaps = 0
  for (const char of needle) {
    const next = haystack.indexOf(char, at + 1)
    if (next < 0) return undefined
    if (at >= 0) gaps += next - at - 1
    at = next
  }
  return 100 + gaps + path.length / 100
}

export async function findFiles(roots: readonly string[], root: string, query: string, limit = 50) {
  const base = within(roots, root)
  if (!existsSync(base)) throw new WorkbenchError(404, "Složka neexistuje")
  const all = await listFiles(base)
  const scored: { path: string; score: number }[] = []
  for (const path of all) {
    const score = fuzzyScore(path, query)
    if (score !== undefined) scored.push({ path, score })
  }
  scored.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path))
  return { files: scored.slice(0, limit).map((item) => item.path), truncated: scored.length > limit }
}

export async function grep(roots: readonly string[], root: string, query: string, options: { regex?: boolean; caseSensitive?: boolean; limit?: number }) {
  const base = within(roots, root)
  if (!query) return { matches: [], truncated: false }
  const limit = Math.min(Math.max(1, options.limit ?? 300), 2000)
  const matches: WorkbenchMatch[] = []
  const args = ["--json", "--hidden", "--glob", "!.git/", "--max-columns", "400", "--max-filesize", "2M", options.caseSensitive ? "--case-sensitive" : "--smart-case"]
  if (!options.regex) args.push("--fixed-strings")
  args.push("--", query, ".")
  const stopped = await ripgrep(args, base, (line) => {
    const event = JSON.parse(line) as { type: string; data?: { path?: { text?: string }; line_number?: number; lines?: { text?: string }; submatches?: { start: number }[] } }
    if (event.type !== "match" || !event.data?.path?.text) return true
    const text = (event.data.lines?.text ?? "").replace(/\r?\n$/, "")
    // ripgrep counts bytes; the editor counts characters.
    const byte = event.data.submatches?.[0]?.start ?? 0
    matches.push({
      path: relative(base, resolve(base, event.data.path.text)),
      line: event.data.line_number ?? 1,
      column: Buffer.from(text).subarray(0, byte).toString("utf8").length + 1,
      text: text.length > 300 ? `${text.slice(0, 300)}…` : text
    })
    return matches.length < limit
  })
  return { matches, truncated: stopped && matches.length >= limit }
}
