import { Effect } from "effect"
import { withApi, getApplication } from "../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi((_chat, request) => Effect.gen(function*() {
  return yield* Effect.promise(async () => (await getApplication()).login(request))
}))
