import { readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"

/**
 * File and folder icons for the editor's tree, from Material Icon Theme (MIT), the icon set most VS
 * Code users know. The SVGs are copied next to the app as `file-icons/*.svg`, and a compact manifest
 * (`file-icons/manifest.json`) maps names and extensions to them; the app loads both only when a tree
 * is shown, so none of it ends up in the JavaScript bundle.
 */
const root = dirname(fileURLToPath(import.meta.resolve("material-icon-theme/package.json")))
export const iconDirectory = join(root, "icons")

type Definitions = Record<string, { iconPath: string }>
type Names = Record<string, string> | undefined

export const compactManifest = () => {
  const manifest = JSON.parse(readFileSync(join(root, "dist", "material-icons.json"), "utf8")) as {
    iconDefinitions: Definitions
    file: string
    folder: string
    folderExpanded: string
    fileExtensions: Names
    fileNames: Names
    folderNames: Names
    folderNamesExpanded: Names
    light?: { fileExtensions?: Names; fileNames?: Names; folderNames?: Names; folderNamesExpanded?: Names }
  }
  const icon = (id: string) => {
    const path = manifest.iconDefinitions[id]?.iconPath
    return path ? basename(path, ".svg") : undefined
  }
  const names = (map: Names) =>
    Object.fromEntries(Object.entries(map ?? {}).flatMap(([key, id]) => {
      const name = icon(id)
      return name ? [[key.toLowerCase(), name]] : []
    }))
  return JSON.stringify({
    file: icon(manifest.file),
    folder: icon(manifest.folder),
    folderExpanded: icon(manifest.folderExpanded),
    fileExtensions: names(manifest.fileExtensions),
    fileNames: names(manifest.fileNames),
    folderNames: names(manifest.folderNames),
    folderNamesExpanded: names(manifest.folderNamesExpanded),
    light: {
      fileExtensions: names(manifest.light?.fileExtensions),
      fileNames: names(manifest.light?.fileNames),
      folderNames: names(manifest.light?.folderNames),
      folderNamesExpanded: names(manifest.light?.folderNamesExpanded)
    }
  })
}

export const fileIcons = (): Plugin => ({
  name: "ai-hub-file-icons",
  configureServer(server) {
    server.middlewares.use("/file-icons/", (request, response, next) => {
      const name = (request.url ?? "").slice(1).split("?")[0] ?? ""
      if (name === "manifest.json") {
        response.setHeader("content-type", "application/json")
        response.end(compactManifest())
        return
      }
      if (!/^[\w.-]+\.svg$/.test(name)) return next()
      try {
        const svg = readFileSync(join(iconDirectory, name))
        response.setHeader("content-type", "image/svg+xml")
        response.end(svg)
      } catch {
        next()
      }
    })
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "file-icons/manifest.json", source: compactManifest() })
    for (const file of readdirSync(iconDirectory))
      if (file.endsWith(".svg")) this.emitFile({ type: "asset", fileName: `file-icons/${file}`, source: readFileSync(join(iconDirectory, file)) })
  }
})
