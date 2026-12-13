import { rm } from "node:fs/promises"
import { build } from "vite"

await rm(new URL("../dist/web/", import.meta.url), { recursive: true, force: true })
await import("./prepare-web-assets.mjs")
await build()
await import("./package-web.mjs")
