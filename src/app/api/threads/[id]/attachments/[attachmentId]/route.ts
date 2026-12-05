import { Effect } from "effect"
import { withApi } from "../../../../../../server/runtime.ts"
import { fileResponse } from "../../../../../../server/next-api.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request, context: { params: Promise<{ id: string; attachmentId: string }> }) {
  const { id, attachmentId } = await context.params
  return withApi((chat) => Effect.gen(function*() {
    return yield* chat.attachment(id, attachmentId).pipe(
    Effect.flatMap((file) => fileResponse(file.path, {
      "content-type": file.mime.startsWith("image/") ? file.mime : "application/octet-stream",
      "content-disposition": `${file.mime.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`
    }, "Nenalezeno")),
    Effect.catch(() => Effect.succeed(new Response("Nenalezeno", { status: 404 })))
    )
  }))(request)
}
