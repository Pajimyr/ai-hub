import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { WorkflowSigner, workflowVerifier } from "../src/server/workflows/signing.ts"
import { emptyProviderSettings } from "../src/shared/provider-settings.ts"
import type { WorkerCommand } from "../src/server/workspaces/protocol.ts"

it("pins durable workflow authorization independently of the shared transport bearer token", () => {
  const directory = mkdtempSync(join(tmpdir(), "workflow-signature-")), other = mkdtempSync(join(tmpdir(), "workflow-signature-other-"))
  try {
    const signer = new WorkflowSigner(directory), verify = workflowVerifier(signer.publicKey)
    const envelope: WorkerCommand = { id: "command", jobs: [], workspaces: ["team"], providerSettings: {}, cancel: [], decisions: [], acknowledgements: [], workflows: { jobs: [], cancel: ["run"] } }
    expect(verify(envelope)).toBe(false)
    signer.sign(envelope)
    expect(verify(envelope)).toBe(true)
    expect(verify({ ...envelope, providerSettings: { claude: emptyProviderSettings() } })).toBe(false)
    expect(verify({ ...envelope, cancel: ["forged-agent"] })).toBe(false)
    expect(verify({ ...envelope, id: "forged-command" })).toBe(false)
    expect(verify({ ...envelope, workspaces: ["other"] })).toBe(false)
    expect(verify({ ...envelope, workflows: { ...envelope.workflows!, cancel: ["other"] } })).toBe(false)
    expect(workflowVerifier(new WorkflowSigner(other).publicKey)(envelope)).toBe(false)
    const recipientA = new WorkflowSigner(directory, "worker-a"), recipientB = new WorkflowSigner(directory, "worker-b")
    recipientA.sign(envelope)
    expect(workflowVerifier(recipientB.publicKey)(envelope)).toBe(false)
    expect(() => new WorkflowSigner(directory, "../escape")).toThrow()
    const expired = structuredClone(envelope)
    signer.sign(expired, Date.now() - 120_000)
    expect(verify(expired)).toBe(false)
    expect(new WorkflowSigner(directory).publicKey).toBe(signer.publicKey)
    expect(statSync(join(directory, "workflow-signing-key.pem")).mode & 0o777).toBe(0o600)
  } finally { rmSync(directory, { recursive: true, force: true }); rmSync(other, { recursive: true, force: true }) }
})
