import { execFileSync } from "node:child_process"
import { accessSync, constants, statSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"

/** First Claude Code release that understands the SDK's `--await-initialize`. */
const minimumClaude = [2, 1, 326] as const

const versions = new Map<string, string | undefined>()

const claudeVersion = (file: string) => {
  const key = `${file}:${statSync(file).mtimeMs}`
  if (!versions.has(key)) {
    let version: string | undefined
    try {
      version = /^\d+\.\d+\.\d+/.exec(execFileSync(file, ["--version"], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }))?.[0]
    } catch {
      // A wrapper that cannot report its version is left for the SDK to judge.
    }
    versions.set(key, version)
  }
  return versions.get(key)
}

const isOutdated = (version: string) => {
  const parts = version.split(".").map(Number)
  const index = minimumClaude.findIndex((min, i) => parts[i] !== min)
  return index >= 0 && parts[index]! < minimumClaude[index]!
}

export const findExecutable = (name: string): string | undefined => {
  const dirs = (process.env.PATH ?? "").split(delimiter)
  // Desktop launchers often leave out the directory of Claude's native installer.
  if (name === "claude") dirs.push(join(homedir(), ".local", "bin"))
  const outdated = new Map<string, string>()
  for (const dir of dirs) {
    const file = join(dir, name)
    try {
      accessSync(file, constants.X_OK)
    } catch {
      continue
    }
    if (name !== "claude") return file
    const version = claudeVersion(file)
    if (!version || !isOutdated(version)) return file
    outdated.set(file, version)
  }
  if (outdated.size) {
    const found = [...outdated].map(([file, version]) => `${file} (${version})`).join(", ")
    throw new Error(`Claude Code je zastaralý: ${found}. Je potřeba verze ${minimumClaude.join(".")} nebo novější. Aktualizuj ho, nebo nastav cestu k binárce v nastavení providera.`)
  }
  return undefined
}
