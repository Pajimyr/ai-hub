import { Effect, Schema } from "effect"
import { withApi } from "../../../../../server/runtime.ts"
import { jsonBody } from "../../../../../server/next-api.ts"
import { HarnessAction, HarnessSection } from "../../../../../shared/harness.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    const query = new URL(request.url).searchParams
    const section = yield* Schema.decodeUnknownEffect(HarnessSection)(query.get("section") ?? "summary")
    return yield* chat.harnessView(id, section, query.get("sessionId") ?? undefined)
  }))(request)
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    return yield* chat.harnessAction(id, yield* jsonBody(request, HarnessAction))
  }))(request)
}
