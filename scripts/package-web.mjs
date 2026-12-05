import { cp, mkdir, rm } from "node:fs/promises"

const destination = new URL("../dist/web/", import.meta.url)
await rm(destination, { recursive: true, force: true })
await mkdir(destination, { recursive: true })
// Keep dependency aliases relative so they survive relocation and Electron packaging.
await cp(new URL("../.next/standalone/", import.meta.url), destination, { recursive: true, verbatimSymlinks: true })
await cp(new URL("../.next/static/", import.meta.url), new URL(".next/static/", destination), { recursive: true })
await cp(new URL("../public/", import.meta.url), new URL("public/", destination), { recursive: true })
