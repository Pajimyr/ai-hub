import type { Step } from "../../shared/workspaces.ts"

export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
export function workerCommand(input: {
  origin: string
  token: string
  workspaceId: string
  roots: string
  capacity: number
}) {
  return [
    `AI_HUB_URL=${shellQuote(input.origin)}`,
    `AI_HUB_WORKER_TOKEN=${shellQuote(input.token)}`,
    `AI_HUB_WORKSPACES=${shellQuote(input.workspaceId)}`,
    `AI_HUB_WORKER_ROOTS=${shellQuote(input.roots)}`,
    `AI_HUB_CAPACITY=${shellQuote(String(input.capacity))}`,
    "npm run worker"
  ].join(" \\\n")
}
export function insertVariable(value: string, start: number, end: number, path: string) {
  if (!/^(event(?:\.\w+)*|outputs\.\d+(?:\.\w+)*)$/.test(path))
    throw new Error("Použij cestu event.… nebo outputs.číslo.…")
  const variable = `{{${path}}}`
  return { value: value.slice(0, start) + variable + value.slice(end), cursor: start + variable.length }
}
export function validateVariablePath(path: string, stepIndex: number) {
  const output = /^outputs\.(\d+)(?:\.|$)/.exec(path)
  if (output && Number(output[1]) >= stepIndex) throw new Error("Lze použít jen výstup předchozího kroku.")
}
export function httpFields(value: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error("HTTP krok musí obsahovat platný JSON objekt.")
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("HTTP krok musí být JSON objekt.")
  const object = parsed as Record<string, unknown>
  return {
    object,
    url: typeof object.url === "string" ? object.url : "",
    method: typeof object.method === "string" ? object.method : "GET",
    headers: JSON.stringify(object.headers ?? {}, null, 2),
    body: JSON.stringify(object.body ?? "", null, 2)
  }
}
export function serializeHttp(
  original: string,
  fields: { url: string; method: string; headers: string; body: string }
) {
  const { object } = httpFields(original)
  const headers: unknown = JSON.parse(fields.headers)
  if (
    !headers ||
    typeof headers !== "object" ||
    Array.isArray(headers) ||
    Object.values(headers).some((value) => typeof value !== "string")
  )
    throw new Error("Hlavičky musí být JSON objekt s textovými hodnotami.")
  return JSON.stringify(
    { ...object, url: fields.url, method: fields.method, headers, body: JSON.parse(fields.body) },
    null,
    2
  )
}
export const newStep = (kind: Step["kind"]): Step =>
  kind === "http"
    ? { kind, value: '{\n  "url": "",\n  "method": "POST",\n  "headers": {},\n  "body": {}\n}' }
    : kind === "agent"
      ? { kind, value: "", provider: "demo", model: "demo-fast" }
      : { kind, value: "" }
