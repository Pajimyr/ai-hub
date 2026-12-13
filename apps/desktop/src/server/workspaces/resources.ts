import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import { promisify } from "node:util"
import type { ResourceConfig } from "../../shared/workspaces.ts"
const exec = promisify(execFile)

export const publicRepo = (source: string) => {
  const url = new URL(source)
  // Public GitHub repositories only in v1. No credential helpers, file URLs or SSH.
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !/^\/[\w.-]+\/[\w.-]+(?:\.git)?$/.test(url.pathname)
  )
    throw new Error("Zdroj musí být veřejný HTTPS GitHub repozitář")
  return url.href
}
export const catalog = async (source: string, expectedRevision?: string) => {
  const url = publicRepo(source)
  const dir = await mkdtemp(join(tmpdir(), "ai-hub-skills-"))
  try {
    await exec("git", ["-c", "credential.helper=", "clone", "--depth", "1", "--", url, dir], {
      timeout: 60_000,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "/bin/false",
        SSH_ASKPASS: "/bin/false",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_SYSTEM: "/dev/null"
      }
    })
    const revision = (await exec("git", ["-C", dir, "rev-parse", "HEAD"])).stdout.trim()
    if (expectedRevision && expectedRevision !== revision)
      throw new Error("Zdroj se od prohlížení změnil. Načtěte katalog a potvrďte novou verzi.")
    const skills: ResourceConfig["skills"][number][] = []
    const walk = async (path: string, depth: number) => {
      if (depth > 8 || skills.length >= 200) return
      for (const entry of await readdir(path, { withFileTypes: true })) {
        if (entry.name === ".git" || entry.isSymbolicLink()) continue
        const full = join(path, entry.name)
        if (entry.isDirectory()) await walk(full, depth + 1)
        else if (entry.name === "SKILL.md") {
          const content = await readFile(full, "utf8")
          if (content.length > 200_000) continue
          const name =
            /^name:\s*["']?([\w-]+)/m.exec(content)?.[1] ?? relative(dir, path).replace(/[^\w-]/g, "-")
          if (name) {
            const files: Record<string, string> = {}
            const executables: string[] = []
            let size = 0
            const collect = async (directory: string) => {
              for (const file of await readdir(directory, { withFileTypes: true })) {
                if (file.isSymbolicLink() || file.name === ".git") continue
                const target = join(directory, file.name)
                if (file.isDirectory()) await collect(target)
                else if (file.isFile()) {
                  const info = await stat(target)
                  size += info.size
                  if (size > 10_000_000 || Object.keys(files).length >= 1000)
                    throw new Error("Skill je větší než 10 MB nebo 1000 souborů")
                  const relativePath = relative(path, target)
                  const bytes = await readFile(target)
                  files[relativePath] = bytes.toString("base64")
                  if (info.mode & 0o111) executables.push(relativePath)
                }
              }
            }
            await collect(path)
            skills.push({ name, content, files, executables, source: url, revision })
          }
        }
      }
    }
    await walk(dir, 0)
    return skills
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
/** Immutable per-content snapshots, shared by successive turns but never modified in place. */
export const materializeSkills = (resources: ResourceConfig, directory: string) => {
  const hash = createHash("sha256").update(JSON.stringify(resources.skills)).digest("hex")
  const root = join(directory, hash)
  for (const skill of resources.skills) {
    if (!/^[\w-]+$/.test(skill.name)) throw new Error("Neplatný název skillu")
    const own = join(root, skill.name)
    mkdirSync(own, { recursive: true, mode: 0o700 })
    for (const [file, content] of Object.entries(skill.files ?? {})) {
      const target = resolve(own, file)
      if (!target.startsWith(own + sep)) throw new Error("Soubor skillu musí zůstat v jeho adresáři")
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      writeFileSync(target, Buffer.from(content, "base64"), {
        mode: skill.executables?.includes(file) ? 0o700 : 0o600
      })
    }
    writeFileSync(join(own, "SKILL.md"), skill.content, { mode: 0o600 })
  }
  return root
}
export const skillInstructions = (resources: ResourceConfig | undefined, root?: string) =>
  resources?.skills
    .map(
      (s) =>
        `\n<workspace-skill name="${s.name}" revision="${s.revision}"${root ? ` directory="${join(root, s.name)}"` : ""}>\n${s.content}\n</workspace-skill>`
    )
    .join("\n") ?? ""
