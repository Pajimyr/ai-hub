import { Effect } from "effect"
import { withApi } from "../../../../../../../server/runtime.ts"
import { fileResponse } from "../../../../../../../server/next-api.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request, context: { params: Promise<{ id: string; attachmentId: string }> }) {
  const { id, attachmentId } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    return yield* chat.preview(id, attachmentId).pipe(
    Effect.flatMap((path) => fileResponse(path, { "content-type": "application/pdf" }, "Náhled není k dispozici")),
    Effect.catch(() => Effect.succeed(new Response("Náhled není k dispozici", { status: 404 })))
    )
  }))(request)
}
