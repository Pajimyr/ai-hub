import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi(() => Effect.succeed(new Response("ok")))
