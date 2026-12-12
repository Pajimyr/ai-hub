import { build } from "esbuild"
import { copyFile, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"

await build({ entryPoints: ["src/server/evolu/storage-worker.ts"], outfile: "dist/web/storage-worker.js", bundle: true, platform: "node", format: "esm", target: "node24", packages: "external" })
if (!process.argv.includes("--desktop")) await build({ entryPoints: ["src/server/main.ts"], outfile: "dist/web/server.js", bundle: true, platform: "node", format: "esm", target: "node24", packages: "external" })
await build({ entryPoints: ["src/server/desktop-application.ts"], outfile: "dist/web/desktop-application.js", bundle: true, platform: "node", format: "esm", target: "node24", packages: "external" })
await build({ entryPoints: ["src/server/worker.ts"], outfile: "dist/web/worker.js", bundle: true, platform: "node", format: "esm", target: "node24", packages: "external" })
// A real dependency installation keeps SDK executables and relative links relocatable.
await copyFile(".npmrc", "dist/web/.npmrc")
await copyFile("package.json", "dist/web/package.json")
await copyFile("package-lock.json", "dist/web/package-lock.json")
const installed = spawnSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: "dist/web", stdio: "inherit" })
if (installed.status !== 0) throw new Error("Production dependency installation failed")
// Electron reads the outer app metadata; the server only needs ESM package semantics.
await writeFile("dist/web/package.json", JSON.stringify({ type: "module", private: true }))
