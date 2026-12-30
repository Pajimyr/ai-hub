import { useEffect, useState } from "react"

/** Names and extensions mapped to icon files, as built by scripts/file-icons.ts. */
export interface FileIconManifest {
  readonly file: string
  readonly folder: string
  readonly folderExpanded: string
  readonly fileExtensions: Readonly<Record<string, string>>
  readonly fileNames: Readonly<Record<string, string>>
  readonly folderNames: Readonly<Record<string, string>>
  readonly folderNamesExpanded: Readonly<Record<string, string>>
  readonly light: {
    readonly fileExtensions: Readonly<Record<string, string>>
    readonly fileNames: Readonly<Record<string, string>>
    readonly folderNames: Readonly<Record<string, string>>
    readonly folderNamesExpanded: Readonly<Record<string, string>>
  }
}

const base = `${import.meta.env.BASE_URL}file-icons/`
let loading: Promise<FileIconManifest | undefined> | undefined
let loaded: FileIconManifest | undefined

const load = () =>
  (loading ??= fetch(`${base}manifest.json`)
    .then((response) => (response.ok ? (response.json() as Promise<FileIconManifest>) : undefined))
    .then((manifest) => (loaded = manifest))
    .catch(() => undefined))

/** The manifest once it is loaded; until then (or if it is missing) callers show generic icons. */
export function useFileIcons() {
  const [manifest, setManifest] = useState(loaded)
  useEffect(() => {
    if (loaded) return
    let live = true
    void load().then((result) => {
      if (live) setManifest(result)
    })
    return () => {
      live = false
    }
  }, [])
  return manifest
}

/** Some icons have a variant for light backgrounds. */
export const isLightTheme = () => {
  const scheme = getComputedStyle(document.documentElement).colorScheme.trim()
  return scheme === "light" || (scheme !== "dark" && matchMedia("(prefers-color-scheme: light)").matches)
}

/**
 * The icon for a file the way VS Code picks it: the whole name first (`Dockerfile`, `.gitignore`,
 * `vite.config.ts`), then the longest extension (`test.tsx` before `tsx`; `.env` counts as `env`).
 */
export function fileIconName(manifest: FileIconManifest, name: string, light = false): string {
  const lower = name.toLowerCase()
  const pick = (key: "fileNames" | "fileExtensions", value: string) =>
    (light ? manifest.light[key][value] : undefined) ?? manifest[key][value]
  const byName = pick("fileNames", lower)
  if (byName) return byName
  const parts = lower.split(".")
  for (let index = 1; index < parts.length; index++) {
    const byExtension = pick("fileExtensions", parts.slice(index).join("."))
    if (byExtension) return byExtension
  }
  return manifest.file
}

export function folderIconName(manifest: FileIconManifest, name: string, open: boolean, light = false): string {
  const lower = name.toLowerCase()
  const key = open ? "folderNamesExpanded" : "folderNames"
  return (light ? manifest.light[key][lower] : undefined) ?? manifest[key][lower] ?? (open ? manifest.folderExpanded : manifest.folder)
}

export const fileIconUrl = (icon: string) => `${base}${icon}.svg`
