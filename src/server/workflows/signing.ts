import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto"
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { WorkerCommand } from "../workspaces/protocol.ts"
import { workflowSignaturePayload } from "../../shared/workflow-signature.ts"

export const workflowKeyId = (publicKey: string) => createHash("sha256").update(Buffer.from(publicKey, "base64")).digest("hex")
export class WorkflowSigner {
  private readonly privateKey: ReturnType<typeof createPrivateKey>
  readonly publicKey: string
  readonly keyId: string
  constructor(directory: string, recipientId?: string) {
    if (recipientId && !/^[\w-]{1,120}$/.test(recipientId)) throw new Error("Invalid workflow signing recipient")
    const file = join(directory, recipientId ? `workflow-signing-key-${recipientId}.pem` : "workflow-signing-key.pem")
    if (!existsSync(file)) writeFileSync(file, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" })
    chmodSync(file, 0o600)
    this.privateKey = createPrivateKey(readFileSync(file))
    if (this.privateKey.asymmetricKeyType !== "ed25519") throw new Error("Workflow signing requires an Ed25519 key")
    this.publicKey = createPublicKey(this.privateKey).export({ type: "spki", format: "der" }).toString("base64")
    this.keyId = workflowKeyId(this.publicKey)
  }
  sign(command: WorkerCommand, now = Date.now()) {
    command.workflows ??= { jobs: [], cancel: [] }
    command.workflows.expiresAt = now + 60_000
    command.workflows.signature = sign(null, Buffer.from(workflowSignaturePayload(command)), this.privateKey).toString("base64")
  }
}
export function workflowVerifier(value: string) {
  const key = createPublicKey({ key: Buffer.from(value, "base64"), type: "spki", format: "der" })
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Workflow authorization requires an Ed25519 public key")
  return (command: WorkerCommand) => {
    const signature = command.workflows?.signature
    const expiresAt = command.workflows?.expiresAt
    return typeof expiresAt === "number" && expiresAt >= Date.now() && expiresAt <= Date.now() + 120_000 && typeof signature === "string" && verify(null, Buffer.from(workflowSignaturePayload(command)), key, Buffer.from(signature, "base64"))
  }
}
