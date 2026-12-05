import { forkSession } from "@anthropic-ai/claude-agent-sdk"
import type { ForkSessionHarnessCommand } from "../../../commands.ts"

type Payload = { id: string; options?: Parameters<typeof forkSession>[1] }
export class ClaudeForkSessionHarnessCommand implements ForkSessionHarnessCommand<Payload, ReturnType<typeof forkSession>> {
  readonly kind = "fork-session"
  readonly run = ({ id, options }: Payload): ReturnType<typeof forkSession> => forkSession(id, options)
}
