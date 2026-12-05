import { Layer } from "effect"
import { HarnessRuntime } from "../../src/server/harness/index.ts"
import { runWorker } from "../../src/server/worker.ts"
import { fixtureRuntime } from "./harness.ts"
await runWorker(Layer.succeed(HarnessRuntime, fixtureRuntime))
