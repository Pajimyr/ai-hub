import { AppName, createEvoluApp, createQueryBuilder } from "@evolu/common"
import { createEvoluBinding } from "@evolu/react"
import { createEvoluDeps, createRun } from "@evolu/web"
import { schema } from "./schema.ts"

import { signedOutKey } from "./session.ts"

export const query = createQueryBuilder(schema)

export const { EvoluAppProvider, useEvolu, useQuery, useEvoluApp, useAppOwners, useOwner } = createEvoluBinding<typeof schema>()

function createRuntime() {
  const deps = createEvoluDeps()
  const run = createRun(deps)
  const promise = (async () => {
    const result = await run(createEvoluApp(schema, {
      appName: AppName.orThrow("ai-hub"),
      auth: { type: "InstantStart" },
      createFirstAppOwner: false,
      ...(localStorage.getItem(signedOutKey) === "1" ? { startAppOwnerId: null } : {}),
      transports: []
    }))
    if (!result.ok) throw new Error("Lokální databázi Evolu se nepodařilo otevřít.")
    return result.value
  })()
  return { deps, promise }
}

// Keep the app and its error store together during Vite hot reloads.
const cached = import.meta.hot?.data.evoluRuntime as ReturnType<typeof createRuntime> | undefined
const runtime = cached ?? createRuntime()
if (import.meta.hot) import.meta.hot.data.evoluRuntime = runtime
export const evoluDeps = runtime.deps
export const evoluAppPromise = runtime.promise
