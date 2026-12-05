import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"
import { jsonBody } from "../../../server/next-api.ts"
import { CreateProjectBody } from "../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const POST = withApi((chat, request) => Effect.gen(function*() {
  return yield* chat.createProject((yield* jsonBody(request, CreateProjectBody)).path)
}))
