import { homedir } from "node:os"
import { join } from "node:path"
import { createNextApi } from "./next-api.ts"
import { readToken } from "./token.ts"

type Application = ReturnType<typeof createNextApi>
const shared = globalThis as typeof globalThis & { aiHubApplication?: Promise<Application> }

/** One store, provider registry and agent lifecycle across requests and development reloads. */
export const getApplication = (): Promise<Application> => shared.aiHubApplication ??= (async () => {
  const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
  const token = readToken(dataDir)
  const application = createNextApi(dataDir, token)
  await application.ready()
  console.log(`\n  Otevři: http://127.0.0.1:${process.env.PORT ?? 4317}/api/login?token=${token}\n`)
  // Disposing the Effect scope interrupts running agents and flushes their state.
  process.once("SIGTERM", () => { void application.dispose() })
  process.once("SIGINT", () => { void application.dispose() })
  return application
})()

export const withApi = (action: Parameters<Application["handle"]>[1]) => async (request: Request) =>
  (await getApplication()).handle(request, action)
