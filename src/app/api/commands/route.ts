import { Effect, Schema } from "effect"
import { withApi } from "../../../server/runtime.ts"
import { ProviderId } from "../../../shared/schema.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi((chat, request) => Effect.gen(function*() {
  const query = new URL(request.url).searchParams
  const provider = yield* Schema.decodeUnknownEffect(ProviderId)(query.get("provider"))
  return yield* chat.commands(provider, query.get("cwd") ?? "")
}))
