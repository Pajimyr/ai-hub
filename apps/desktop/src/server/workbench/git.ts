import { execFile } from "node:child_process"
import { readdir } from "node:fs/promises"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import type { WorkbenchEntry, WorkbenchGitFile, WorkbenchGitStatus } from "../../shared/workbench.ts"
import { within, WorkbenchError } from "./files.ts"

const MAX_ENTRIES = 5000
const MAX_STATUS = 2000
const MAX_SHOW = 2 * 1024 * 1024

/** One level of the project tree: folders first, then files, both by name. `.git` is left out. */
export async function listDirectory(roots: readonly string[], root: string, path: string) {
  const target = within(roots, root, path)
  const dirents = await readdir(target, { withFileTypes: true }).catch(() => {
    throw new WorkbenchError(404, "Složka neexistuje")
  })
  const entries: WorkbenchEntry[] = []
  for (const entry of dirents) {
    if (entry.name === ".git") continue
    // A symlink to a folder is listed as a folder; reading it later still goes through `within`.
    const dir = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(join(target, entry.name))))
    entries.push({ name: entry.name, path: join(target, entry.name), type: dir ? "dir" : "file" })
  }
  const sorted = entries.toSorted((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
  return { entries: sorted.slice(0, MAX_ENTRIES), truncated: sorted.length > MAX_ENTRIES }
}

const isDirectory = (path: string) =>
  readdir(path).then(
    () => true,
    () => false
  )

interface GitResult {
  readonly code: number
  readonly stdout: string
}

/** Never takes the index lock, so polling the status cannot collide with the agent's own git commands. */
const git = (cwd: string, args: string[]) =>
  new Promise<GitResult>((done, fail) => {
    execFile(
      "git",
      args,
      { cwd, maxBuffer: MAX_SHOW * 2, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" }, encoding: "utf8" },
      (error, stdout) => {
        if (error?.code === "ENOENT") return fail(new WorkbenchError(500, "Git na workeru není k dispozici"))
        // Any other failure (including output over `maxBuffer`) counts as a failed command.
        done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout })
      }
    )
  })

/** Parses `git status --porcelain=v1 -z`. Paths are relative to the repository top. */
export const parseStatus = (output: string, top: string): WorkbenchGitFile[] => {
  const parts = output.split("\0")
  const files: WorkbenchGitFile[] = []
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (part.length < 4) continue
    const staged = part[0]!
    const unstaged = part[1]!
    const path = join(top, part.slice(3))
    if (staged === "R" || staged === "C") {
      const from = parts[++index]
      files.push({ path, staged, unstaged, ...(from ? { from: join(top, from) } : {}) })
    } else files.push({ path, staged, unstaged })
  }
  return files
}

export async function gitStatus(roots: readonly string[], root: string): Promise<WorkbenchGitStatus> {
  const cwd = within(roots, root)
  const top = await git(cwd, ["rev-parse", "--show-toplevel"])
  if (top.code !== 0) return { top: null, branch: null, files: [], truncated: false }
  const repository = top.stdout.trim()
  const [status, branch] = await Promise.all([
    git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"])
  ])
  if (status.code !== 0) throw new WorkbenchError(500, "Git status selhal")
  // Only files the workspace may open; a repository can reach above the allowed folders.
  const files = parseStatus(status.stdout, repository).filter((file) => {
    try {
      within(roots, root, dirname(file.path))
      return true
    } catch {
      return false
    }
  })
  return {
    top: repository,
    branch: branch.code === 0 ? branch.stdout.trim() || null : null,
    files: files.slice(0, MAX_STATUS),
    truncated: files.length > MAX_STATUS
  }
}

/** The file in HEAD or in the index; `null` when it is not there (new or untracked file). */
export async function gitShow(roots: readonly string[], root: string, path: string, ref: "HEAD" | "index") {
  // The file itself may be deleted, so the access check goes through its folder.
  const absolute = resolve(root, path)
  const target = within(roots, root, dirname(absolute))
  const file = join(target, basename(absolute))
  const top = await git(target, ["rev-parse", "--show-toplevel"])
  if (top.code !== 0) throw new WorkbenchError(400, "Soubor není v git repozitáři")
  const name = relative(top.stdout.trim(), file).split(sep).join("/")
  const shown = await git(target, ["show", `${ref === "HEAD" ? "HEAD" : ""}:${name}`])
  if (shown.code !== 0) return { content: null }
  if (shown.stdout.length > MAX_SHOW || shown.stdout.includes("\0")) return { content: null }
  return { content: shown.stdout }
}
