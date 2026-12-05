import { handleApi } from "../../../server/runtime.ts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handleApi
export const HEAD = handleApi
export const POST = handleApi
export const PUT = handleApi
export const PATCH = handleApi
export const DELETE = handleApi
export const OPTIONS = handleApi
