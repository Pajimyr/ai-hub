import { Effect } from "effect"
import { withApi } from "../../../server/runtime.ts"
import { eventStream } from "../../../server/next-api.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withApi((chat) => Effect.sync(() => eventStream(chat)))
