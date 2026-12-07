export const workspaceId = () => new URL(location.href).searchParams.get("workspace") ?? ""
export const apiUrl = (path: string) => {
  const url = new URL(path, location.origin)
  const id = workspaceId()
  if (id) url.searchParams.set("workspace", id)
  return url.pathname + url.search
}
export const workspaceRequest = async <A>(path: string, body?: unknown): Promise<A> => {
  const response = await fetch(
    apiUrl(path),
    body === undefined
      ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
  )
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(response.status === 401 ? "Chybí přístup. Otevři odkaz s přístupovým tokenem." : data.error ?? `Chyba ${response.status}`), { status: response.status })
  return data as A
}
export const workspaceAction = <A = unknown>(op: string, fields: Record<string, unknown> = {}) =>
  workspaceRequest<A>("/api/workspaces/action", { op, ...fields })
export const switchWorkspace = (id: string) => {
  const url = new URL(location.href)
  url.searchParams.set("workspace", id)
  url.hash = ""
  location.assign(url.href)
}

/** A transient backend outage can use the already authenticated local archive. */
export const backendUnavailable = (error: unknown): boolean => error instanceof TypeError ||
  (!!error && typeof error === "object" && "status" in error && typeof error.status === "number" && error.status >= 500)
