import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"

const assets = new URL("../public/generated/", import.meta.url)
await mkdir(assets, { recursive: true })

// Keep the original SVG as the source of truth, including its SMIL animation.
const ghost = await readFile(new URL("../dusik_animace.svg", import.meta.url), "utf8")
await writeFile(new URL("duch.svg", assets), ghost)
await writeFile(new URL("duch-thinking.svg", assets), ghost.replaceAll('dur="11s"', 'dur="5.5s"'))
await copyFile(
  new URL(import.meta.resolve("pdfjs-dist/build/pdf.worker.min.mjs")),
  new URL("pdf.worker.min.mjs", assets)
)
