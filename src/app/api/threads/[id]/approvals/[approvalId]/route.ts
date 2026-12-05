import { Effect } from "effect"
import { withApi } from "../../../../../../server/runtime.ts"
import { jsonBody } from "../../../../../../server/next-api.ts"
import { DecisionBody } from "../../../../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request, context: { params: Promise<{ id: string; approvalId: string }> }) {
  const { id, approvalId } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    yield* chat.decide(id, approvalId, yield* jsonBody(request, DecisionBody))
  }))(request)
}
