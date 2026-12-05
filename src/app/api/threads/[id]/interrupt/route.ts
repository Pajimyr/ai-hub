import { Effect } from "effect"
import { withApi } from "../../../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    yield* chat.interrupt(id)
  }))(request)
}
