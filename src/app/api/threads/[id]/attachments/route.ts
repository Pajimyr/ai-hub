import { Effect } from "effect"
import { withApi } from "../../../../../server/runtime.ts"
import { jsonBody } from "../../../../../server/next-api.ts"
import { UploadBody } from "../../../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    const { name, data } = yield* jsonBody(request, UploadBody)
    return yield* chat.upload(id, name, data)
  }))(request)
}
