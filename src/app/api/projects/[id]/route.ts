import { Effect } from "effect"
import { withApi } from "../../../../server/runtime.ts"
import { jsonBody } from "../../../../server/next-api.ts"
import { UpdateProjectBody } from "../../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    yield* chat.updateProject(id, yield* jsonBody(request, UpdateProjectBody))
  }))(request)
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    yield* chat.removeProject(id)
  }))(request)
}
