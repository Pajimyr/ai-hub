import { Effect } from "effect"
import { withApi } from "../../../../../server/runtime.ts"
import { jsonBody } from "../../../../../server/next-api.ts"
import { SendMessageBody } from "../../../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    const { text, attachments, issues } = yield* jsonBody(request, SendMessageBody)
    yield* chat.send(id, text, attachments ?? [], issues ?? [])
  }))(request)
}
