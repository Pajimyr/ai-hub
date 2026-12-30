import { createRequire } from "node:module"
import { createHash, randomUUID } from "node:crypto"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { lstat, mkdir, readFile, realpath, rename, rm, symlink } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { installedPluginSchema, pluginManifestSchema, type InstalledPlugin, type PluginManifest } from "../../shared/workflows.ts"
import type { PluginContext, PluginExports, PluginFactory } from "../../shared/plugin-sdk.ts"
import { CORE_PLUGIN_ID, CORE_PLUGIN_SOURCE, createCorePlugin } from "./builtins.ts"

const exec = promisify(execFile)
const git = async (args: string[], cwd?: string) => (await exec("git", ["-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never", ...args], {
  cwd, timeout: 60_000, maxBuffer: 2 * 1024 * 1024,
  env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" }
})).stdout.trim()
const sourceKey = (source: string) => createHash("sha256").update(source).digest("hex")
const commitPattern = /^[a-f0-9]{40}$/
export const manifestFile = "ai-hub-plugin.json"

const validateSource = (source: string, allowLocal: boolean) => {
  if (source.startsWith("https://")) {
    const url = new URL(source)
    if (url.username || url.password || url.search || url.hash) throw new Error("Plugin Git URL must not contain credentials, query or fragment")
    return
  }
  if (allowLocal && isAbsolute(source)) return
  throw new Error("Plugins require an HTTPS Git repository; local repositories require explicit operator opt-in")
}
const safeEntry = async (directory: string, entry: string) => {
  const segments = entry.split("/")
  if (isAbsolute(entry) || segments.some(segment => !segment || [".", "..", ".git", "node_modules"].includes(segment)))
    throw new Error("Plugin entry must be a relative .mjs path without parent traversal")
  let path = directory
  for (const segment of segments) {
    path = join(path, segment)
    if ((await lstat(path)).isSymbolicLink()) throw new Error("Plugin entry must not use symlinks")
  }
  const actual = await realpath(path), rel = relative(await realpath(directory), actual)
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("Plugin entry escapes its checkout")
  if (!(await lstat(actual)).isFile()) throw new Error("Plugin entry must be a file")
  return actual
}
const readManifest = async (directory: string): Promise<PluginManifest> => {
  if ((await lstat(join(directory, manifestFile))).isSymbolicLink()) throw new Error("Plugin manifest cannot be a symlink")
  const manifest = pluginManifestSchema.parse(JSON.parse(await readFile(join(directory, manifestFile), "utf8")))
  for (const names of Object.values(manifest.exports)) if (new Set(names).size !== names.length) throw new Error("Duplicate plugin export name")
  await safeEntry(directory, manifest.entry)
  return manifest
}

/** Fetch and inspect data only. This function never imports or evaluates plugin code. */
export async function inspectPlugin(source: string, revision: string | undefined, cacheDir: string, options: { allowLocal?: boolean } = {}): Promise<InstalledPlugin> {
  validateSource(source, options.allowLocal ?? process.env.AI_HUB_ALLOW_LOCAL_PLUGINS === "1")
  if (revision && (revision.startsWith("-") || !/^[\w./-]+$/.test(revision))) throw new Error("Invalid Git revision")
  const parent = join(cacheDir, sourceKey(source))
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const temporary = join(parent, `.fetch-${randomUUID()}`)
  try {
    await git(["clone", "--no-checkout", "--no-local", "--", source, temporary])
    const commit = await git(["rev-parse", "--verify", "--end-of-options", `${revision || "HEAD"}^{commit}`], temporary)
    if (!commitPattern.test(commit)) throw new Error("Git did not resolve an immutable commit")
    await git(["checkout", "--detach", commit, "--"], temporary)
    const manifest = await readManifest(temporary)
    const directory = join(parent, commit)
    try { await rename(temporary, directory) } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && ["EEXIST", "ENOTEMPTY"].includes(String(error.code)))) throw error
    }
    return { id: manifest.id, source, revision: commit, manifest, installedAt: Date.now(), installedBy: "" }
  } finally { await rm(temporary, { recursive: true, force: true }) }
}

export interface LoadedPlugin {
  installation: InstalledPlugin
  create: PluginFactory
}
export interface PluginRegistry {
  plugins: Map<string, LoadedPlugin>
  context: PluginContext
}
const validateExports = (exports: PluginExports, manifest: PluginManifest) => {
  if (!exports || typeof exports !== "object") throw new Error("Plugin factory must return an export registry")
  for (const kind of ["tools", "steps", "workflows", "webhooks"] as const) {
    const actual = Object.keys(exports[kind] ?? {}).toSorted(), expected = [...manifest.exports[kind]].toSorted()
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Plugin ${manifest.id} ${kind} do not match its manifest`)
    for (const name of actual) {
      const value = exports[kind]![name]
      if (kind === "webhooks") {
        if (typeof value !== "function") throw new Error(`Invalid plugin webhook ${manifest.id}/${name}`)
      } else {
        if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" ||
          !("inputSchema" in value) || !("outputSchema" in value) || !("execute" in value) || typeof value.execute !== "function")
          throw new Error(`Invalid native Mastra ${kind} export ${manifest.id}/${name}`)
        if (kind === "workflows" && (!("createRun" in value) || typeof value.createRun !== "function"))
          throw new Error(`Invalid native Mastra workflow ${manifest.id}/${name}`)
      }
    }
  }
  return exports
}
export async function instantiatePlugin(plugin: LoadedPlugin, context: PluginContext) {
  return validateExports(await plugin.create(context), plugin.installation.manifest)
}
/** Worker only. Operator trust is required independently of workspace installation permission. */
export async function loadPlugins(installations: InstalledPlugin[], cacheDir: string, context: PluginContext, options: { sources?: string[] } = {}): Promise<PluginRegistry> {
  const sources: unknown = options.sources ?? JSON.parse(process.env.AI_HUB_PLUGIN_SOURCES ?? "[]")
  if (!Array.isArray(sources) || !sources.every(source => typeof source === "string")) throw new Error("AI_HUB_PLUGIN_SOURCES must be a JSON string array")
  const plugins = new Map<string, LoadedPlugin>()
  for (const raw of installations) {
    context.signal?.throwIfAborted()
    const installation = installedPluginSchema.parse(raw)
    if (plugins.has(installation.id) || installation.id !== installation.manifest.id) throw new Error("Duplicate or mismatched plugin ID")
    if (installation.id === CORE_PLUGIN_ID && installation.source === CORE_PLUGIN_SOURCE) {
      // Built-in steps ship with the worker code itself; no Git fetch, no operator trust needed.
      plugins.set(installation.id, { installation, create: createCorePlugin })
      continue
    }
    if (!sources.includes("*") && !sources.includes(installation.source)) throw new Error(`Worker operator has not trusted plugin source ${installation.source}`)
    let directory = join(cacheDir, sourceKey(installation.source), installation.revision)
    try { await lstat(directory) } catch {
      await inspectPlugin(installation.source, installation.revision, cacheDir, { allowLocal: isAbsolute(installation.source) })
    }
    directory = resolve(directory)
    if (await git(["rev-parse", "HEAD"], directory) !== installation.revision) throw new Error("Plugin checkout revision differs from pinned revision")
    await git(["diff", "--exit-code", "HEAD", "--"], directory)
    const manifest = await readManifest(directory)
    if (JSON.stringify(manifest) !== JSON.stringify(installation.manifest)) throw new Error("Plugin manifest differs from installed revision")
    const entry = await safeEntry(directory, manifest.entry)
    // Plugins consume exactly the host's dependencies. No npm install, lifecycle scripts or bundled SDK copy.
    const modules = join(directory, "node_modules")
    try { await lstat(modules) } catch {
      // npm workspaces hoist dependencies; source and standalone bundles must
      // resolve the actual host installation rather than assume a checkout layout.
      const candidates = createRequire(import.meta.url).resolve.paths("@mastra/core") ?? []
      let dependencyRoot: string | undefined
      for (const candidate of candidates) {
        try { await lstat(join(candidate, "@mastra/core/package.json")); dependencyRoot = candidate; break } catch { /* try parent */ }
      }
      if (!dependencyRoot) throw new Error("Host workflow dependencies are missing")
      try { await symlink(dependencyRoot, modules, "dir") } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) throw error
      }
    }
    context.signal?.throwIfAborted()
    const module: unknown = await import(pathToFileURL(entry).href)
    if (!module || typeof module !== "object" || !("createPlugin" in module) || typeof module.createPlugin !== "function") throw new Error("Plugin entry must export createPlugin(context)")
    const create = module.createPlugin as PluginFactory
    plugins.set(installation.id, { installation, create })
  }
  return { plugins, context }
}
