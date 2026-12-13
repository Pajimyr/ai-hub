import { apiUrl } from "./workspace-api.ts"
import { useEffect, useReducer } from "react"
import type { ServerEvent } from "../shared/schema.ts"
import { initialState, reducer, type State } from "../shared/client-state.ts"

export { initialState, reducer }
export type { State }
/** Mirrors server state over SSE. Every (re)connect starts with a fresh snapshot. */
export const useServerState = (): State => {
  const [state, dispatch] = useReducer(reducer, initialState)
  useEffect(() => {
    let source: EventSource
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source = new EventSource(apiUrl("/api/events"))
      source.addEventListener("message", (event) => dispatch(JSON.parse(event.data) as ServerEvent))
      source.addEventListener("open", () => dispatch({ type: "connection", connected: true }))
      source.addEventListener("error", () => {
        dispatch({ type: "connection", connected: false })
        // EventSource hides the status code, so ask separately.
        void fetch(apiUrl("/api/ping")).then((response) => {
          if (response.status === 401) dispatch({ type: "unauthorized" })
        }, () => {})
        // A non-200 reply (server still starting, proxy error) closes the source for good.
        if (source.readyState === EventSource.CLOSED) {
          clearTimeout(retry)
          retry = setTimeout(connect, 1000)
        }
      })
    }
    connect()
    return () => {
      clearTimeout(retry)
      source.close()
    }
  }, [])
  return state
}

export { isRunning } from "../shared/threads.ts"
