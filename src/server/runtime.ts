import { initializeDatabase, flushDatabase } from "./database.ts"
import { homedir } from "node:os"
import { join } from "node:path"
import { createNextApi } from "./next-api.ts"
import { readToken } from "./token.ts"

type Application = ReturnType<typeof createNextApi>
const shared = globalThis as typeof globalThis & { aiHubApplication?: Promise<Application> }

/** One store, harness registry and agent lifecycle across requests and development reloads. */
export const getApplication = (): Promise<Application> => shared.aiHubApplication ??= (async () => {
  const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
  await initializeDatabase(dataDir)
  const token = readToken(dataDir)
  await flushDatabase(dataDir)
  const application = createNextApi(dataDir, token)
  await application.ready()
  console.log(`\n  Otevři: http://127.0.0.1:${process.env.PORT ?? 4317}/api/login?token=${token}\n`)
  // Disposing the Effect scope interrupts running agents and flushes their state.
  process.once("SIGTERM", () => { void application.dispose() })
  process.once("SIGINT", () => { void application.dispose() })
  return application
})()

export const dispatch = async (request: Request) => (await getApplication()).handle(request)
