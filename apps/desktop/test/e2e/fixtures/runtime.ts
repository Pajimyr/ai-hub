import { Layer } from "effect"
import { createApplication } from "../../../src/server/application.ts"
import { HarnessRuntime } from "../../../src/server/harness/index.ts"
import { fixtureRuntime } from "../../fixtures/harness.ts"

// Preloaded only by the e2e launcher; production never imports the offline test harness.
const shared = globalThis as typeof globalThis & { aiHubApplication?: Promise<ReturnType<typeof createApplication>> }
shared.aiHubApplication ??= Promise.resolve(createApplication(process.env.AI_HUB_DATA!, "fixture", Layer.succeed(HarnessRuntime, fixtureRuntime)))
