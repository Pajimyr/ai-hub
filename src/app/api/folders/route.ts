import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi((chat, request) => Effect.gen(function*() {
  const query = new URL(request.url).searchParams
  return yield* chat.folders(query.get("path") ?? "", query.get("hidden") === "1")
}))
