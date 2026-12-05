import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi((chat, request) => Effect.gen(function*() {
  return yield* chat.issues(new URL(request.url).searchParams.get("cwd") ?? "")
}))
