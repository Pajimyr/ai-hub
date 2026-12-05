import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"
import { jsonBody } from "../../../server/next-api.ts"
import { Settings } from "../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const PUT = withApi((chat, request) => Effect.gen(function*() {
  yield* chat.updateSettings(yield* jsonBody(request, Settings))
}))
