import { useEffect, useReducer, useState } from "react"
import { AppState } from "react-native"
import { initialState, reducer } from "../../desktop/src/shared/client-state"
import type { WorkspacesView } from "../../desktop/src/shared/workspaces"
import { request, RequestError, stream, type Connection } from "./api"

export function useForeground() {
  const [active, setActive] = useState(AppState.currentState === "active" || AppState.currentState === null)
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => setActive(state === "active"))
    return () => subscription.remove()
  }, [])
  return active
}

export function useWorkspaces(connection: Connection, active: boolean) {
  const [view, setView] = useState<WorkspacesView>()
  const [error, setError] = useState("")
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const next = await request<WorkspacesView>(connection, "/api/workspaces", { signal: controller.signal })
        if (controller.signal.aborted) return
        setView(next)
        setError("")
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error))
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => { void refresh() }, 3500)
      }
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [active, connection])
  return { view, error }
}

export function useThreadStream(connection: Connection, workspace: string, active: boolean) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = 1000
    const connect = async () => {
      try {
        await stream(connection, workspace, event => {
          if (controller.signal.aborted) return
          if (event.type === "snapshot") { delay = 1000; setError("") }
          dispatch(event)
        }, controller.signal)
      } catch (error) {
        if (controller.signal.aborted) return
        setError(error instanceof Error ? error.message : String(error))
        if (error instanceof RequestError && error.status === 401) dispatch({ type: "unauthorized" })
      }
      if (controller.signal.aborted) return
      dispatch({ type: "connection", connected: false })
      timer = setTimeout(() => { void connect() }, delay)
      delay = Math.min(delay * 2, 8000)
    }
    void connect()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [connection, workspace, active])
  return { state, error }
}
