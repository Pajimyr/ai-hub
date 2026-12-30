// Opens a file mentioned in the chat. The text comes from a model, so only known document
// types are accepted and nothing is ever executed.
const { execFile } = require("node:child_process")
const { stat } = require("node:fs/promises")
const { homedir } = require("node:os")
const { basename, extname, resolve } = require("node:path")
const { promisify } = require("node:util")

const run = promisify(execFile)

const viewed = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf"])
const edited = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".mdx", ".css", ".scss", ".html", ".xml", ".svg",
  ".yml", ".yaml", ".toml", ".py", ".rb", ".rs", ".go", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp",
  ".cs", ".php", ".sh", ".sql", ".txt", ".env", ".lock", ".prisma", ".vue", ".svelte", ".ini", ".conf", ".cfg", ".csv", ".log"
])
const names = new Set(["Dockerfile", "Makefile", ".gitignore", ".env"])

const isFile = (path) => stat(path).then((info) => info.isFile(), () => false)

/** The mentioned file, also when only its name or the end of its path was written. */
const resolveFile = async (cwd, reference) => {
  const match = /^(.*?)(?:(?::|#L)(\d+)(?:[:-]L?\d+)?)?$/.exec(reference)
  const name = match[1].replace(/^~(?=\/)/, homedir())
  const line = match[2]
  if (!viewed.has(extname(name).toLowerCase()) && !edited.has(extname(name).toLowerCase()) && !names.has(basename(name))) return undefined
  const direct = resolve(cwd, name)
  if (await isFile(direct)) return { path: direct, line }
  const listed = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd, maxBuffer: 32 * 1024 * 1024 })
    .then(({ stdout }) => stdout.split("\0"), () => [])
  const tail = `/${name.replace(/^\.\//, "")}`
  const found = listed.filter((path) => `/${path}`.endsWith(tail)).toSorted((a, b) => a.length - b.length)[0]
  return found && (await isFile(resolve(cwd, found))) ? { path: resolve(cwd, found), line } : undefined
}

/** Returns an error message for the user, or an empty string on success. */
const openFile = async (shell, cwd, reference) => {
  if (typeof cwd !== "string" || typeof reference !== "string") return "Neplatný soubor"
  const file = await resolveFile(cwd, reference)
  if (!file) return "Soubor nenalezen"
  if (!viewed.has(extname(file.path).toLowerCase())) {
    const target = file.line ? `${file.path}:${file.line}` : file.path
    if (await run("code", ["-g", target]).then(() => true, () => false)) return ""
  }
  return shell.openPath(file.path)
}

module.exports = { openFile, resolveFile }
