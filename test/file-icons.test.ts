import { existsSync } from "node:fs"
import { expect, it } from "vitest"
import { compactManifest } from "../scripts/file-icons.ts"
import { fileIconName, folderIconName, type FileIconManifest } from "../src/web/workbench/fileIcons.ts"

const manifest = JSON.parse(compactManifest()) as FileIconManifest

it("picks file icons the way VS Code does: whole name first, then the longest extension", () => {
  const icons = Object.fromEntries(
    ["App.tsx", "store.ts", "Dockerfile", ".htaccess", ".env", ".env.local", "vite.config.ts", "README.md", "package.json", ".gitignore", "styles.css", "notes.xyz"].map((name) => [name, fileIconName(manifest, name)])
  )
  expect(icons).toMatchObject({
    "App.tsx": "react_ts",
    "store.ts": "typescript",
    Dockerfile: "docker",
    ".htaccess": "xml",
    ".env": "tune",
    ".env.local": "tune",
    "vite.config.ts": "vite",
    "README.md": "readme",
    "package.json": "nodejs",
    ".gitignore": "git",
    "notes.xyz": "file"
  })
  expect(folderIconName(manifest, "src", false)).toBe("folder-src")
  expect(folderIconName(manifest, "src", true)).toBe("folder-src-open")
  expect(folderIconName(manifest, "whatever", true)).toBe("folder-open")
  for (const icon of Object.values(icons)) expect(existsSync(`node_modules/material-icon-theme/icons/${icon}.svg`)).toBe(true)
})
