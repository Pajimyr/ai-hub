import { initializeDatabase, flushDatabase } from "./database.ts"
import { homedir } from "node:os"
import { join } from "node:path"
import { createApplication } from "./application.ts"
import { readToken } from "./token.ts"

type Application = ReturnType<typeof createApplication>
const shared = globalThis as typeof globalThis & { aiHubApplication?: Promise<Application> }

/** One store, harness registry and agent lifecycle across requests and development reloads. */
export const getApplication = (): Promise<Application> => shared.aiHubApplication ??= (async () => {
  const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
  await initializeDatabase(dataDir)
  const token = readToken(dataDir)
  await flushDatabase(dataDir)
  const application = createApplication(dataDir, token)
  await application.ready()
  process.send?.({ type: "ai-hub-ready", token })
  console.log(`\n  Otevři: http://127.0.0.1:${process.env.PORT ?? 4317}/api/login?token=${token}\n`)
  return application
})()
