import { installPolyfills } from "@evolu/common/polyfills"
import * as E from "@evolu/common"
import { createRelay, createRelayDeps, createNodeJsSqliteDriver } from "@evolu/nodejs"
import { join } from "node:path"
import { parentPort, workerData } from "node:worker_threads"
installPolyfills()
const output = E.createConsoleStoreOutput(), console = E.createConsole({ output })
console.setLevel("silent")
const run = E.createRun({ ...createRelayDeps(), console, createSqliteDriver: (name: E.Name, options?: Parameters<typeof createNodeJsSqliteDriver>[1]) => createNodeJsSqliteDriver(join(workerData.directory, name) as E.Name, options) })
const relay = await run.ok(createRelay({ name: E.Name.orThrow("relay"), port: E.Port.orThrow(0), isOwnerWithinQuota: () => true }))
parentPort!.postMessage({ url: `ws://127.0.0.1:${relay.port}/` }, [])
parentPort!.once("message", async () => { await relay[Symbol.asyncDispose](); await run[Symbol.asyncDispose](); parentPort!.postMessage({ closed: true }, []); parentPort!.close() })
