import { Layer } from "effect"
import { createNextApi } from "../../../src/server/next-api.ts"
import { HarnessRuntime } from "../../../src/server/harness/index.ts"
import { fixtureRuntime } from "../../fixtures/harness.ts"

// Preloaded only by the e2e launcher; production never imports the offline test harness.
const shared = globalThis as typeof globalThis & { aiHubApplication?: Promise<ReturnType<typeof createNextApi>> }
shared.aiHubApplication ??= Promise.resolve(createNextApi(process.env.AI_HUB_DATA!, "fixture", Layer.succeed(HarnessRuntime, fixtureRuntime)))
