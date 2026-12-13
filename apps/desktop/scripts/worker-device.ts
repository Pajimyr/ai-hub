import { parseArgs } from "node:util"
import { randomBytes, randomUUID } from "node:crypto"
import { chmodSync, mkdirSync, renameSync, writeFileSync, existsSync, unlinkSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { deviceHash, readDeviceGrants, type DeviceGrant } from "../src/server/device-worker.ts"

const { values } = parseArgs({ options: {
  file: { type: "string" }, account: { type: "string" }, workspace: { type: "string" }, root: { type: "string", multiple: true },
  provider: { type: "string", multiple: true }, "max-mode": { type: "string", default: "ask" }, revoke: { type: "string" }
} })
if (!values.file) throw new Error("Use --file /private/devices.json and either --revoke ID or --account OWNER_ID --workspace ID --root PATH --provider claude|codex [--max-mode ask]")
const file = resolve(values.file), previous = existsSync(file) ? readDeviceGrants(file) : []
mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
const token = randomBytes(32).toString("base64url")
const grant = { id: randomUUID(), tokenHash: deviceHash(token), accountId: values.account, workspaceId: values.workspace,
  roots: values.root?.map(root => resolve(root)), providers: values.provider, maxMode: values["max-mode"] } as DeviceGrant
const grants = values.revoke ? previous.filter(item => item.id !== values.revoke) : [...previous, grant]
const temporary = `${file}.${randomUUID()}.tmp`
try {
  writeFileSync(temporary, JSON.stringify(grants, null, 2) + "\n", { mode: 0o600, flag: "wx" })
  readDeviceGrants(temporary)
  renameSync(temporary, file); chmodSync(file, 0o600)
} catch (error) { try { unlinkSync(temporary) } catch { /* no temporary file */ } throw new Error("Device enrollment failed; check all arguments and private file permissions", { cause: error }) }
if (values.revoke) console.log(`Revoked device ${values.revoke}`)
else console.log(`Device ID: ${grant.id}\nAccount: ${grant.accountId}\nWorkspace: ${grant.workspaceId}\nOne-time device token: ${token}\nEnable explicitly with AI_HUB_WORKER_DEVICES_FILE=${file}. Do not share the main worker token.`)
