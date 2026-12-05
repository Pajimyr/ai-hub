import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"
import { jsonBody } from "../../../server/next-api.ts"
import { CreateThreadBody } from "../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const POST = withApi((chat, request) => Effect.gen(function*() {
  const { projectId, provider, model } = yield* jsonBody(request, CreateThreadBody)
  return yield* chat.createThread(projectId || undefined, provider, model)
}))
