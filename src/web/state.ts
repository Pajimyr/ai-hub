import { useReplica, useReplicaState } from "./local-first/context.tsx"
import { apiUrl } from "./workspace-api.ts"
import { useEffect, useMemo, useReducer } from "react"
import type { Activity, Approval, ProjectInfo, HarnessRuntimeInfo, ServerEvent, Settings, Thread } from "../shared/schema.ts"
import { isRunning } from "../shared/threads.ts"

export interface State {
  readonly loaded: boolean
  readonly connected: boolean
  readonly unauthorized: boolean
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly threads: Readonly<Record<string, Thread>>
  readonly settings: Settings | undefined
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly activity: Readonly<Record<string, Activity>>
}

export const initialState: State = {
  loaded: false,
  connected: false,
  unauthorized: false,
  approvals: {},
  projects: [],
  threads: {},
  settings: undefined,
  harnesses: [],
  activity: {}
}

export type Action =
  | ServerEvent
  | { readonly type: "connection"; readonly connected: boolean }
  | { readonly type: "unauthorized" }

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case "connection":
      return { ...state, connected: action.connected }
    case "unauthorized":
      return { ...state, unauthorized: true }
    case "approvals":
      return { ...state, approvals: { ...state.approvals, [action.threadId]: action.approvals } }
    case "snapshot":
      return {
        ...state,
        loaded: true,
        connected: true,
        unauthorized: false,
        approvals: action.approvals,
        projects: action.projects,
        threads: Object.fromEntries(action.threads.map((t) => [t.id, t])),
        settings: action.settings,
        harnesses: action.harnesses
      }
    case "thread":
      return { ...state, threads: { ...state.threads, [action.thread.id]: action.thread } }
    case "delta":
    case "part": {
      const thread = state.threads[action.threadId]
      if (!thread) return state
      const messages = thread.messages.map((m) => {
        if (m.id !== action.messageId) return m
        const parts = [...(m.parts ?? [])]
        if (action.type === "part") {
          parts[action.index] = action.part
        } else {
          const before = parts[action.index]
          const text = before?.type === "text" ? before.text : ""
          parts[action.index] = { type: "text", text: text.slice(0, action.offset) + action.text }
        }
        return { ...m, parts }
      })
      return { ...state, threads: { ...state.threads, [thread.id]: { ...thread, messages } } }
    }
    case "activity":
      return state.activity[action.threadId] === action.activity
        ? state
        : { ...state, activity: { ...state.activity, [action.threadId]: action.activity } }
    case "deleted": {
      const { [action.threadId]: _gone, ...threads } = state.threads
      return { ...state, threads }
    }
    case "projects":
      return { ...state, projects: action.projects }
    case "harnesses":
      return { ...state, harnesses: action.harnesses }
    case "settings":
      return { ...state, settings: action.settings }
  }
}

/** Mirrors server state over SSE. Every (re)connect starts with a fresh snapshot. */
export const useServerState = (): State => {
  const [state, dispatch] = useReducer(reducer, initialState)
  const replica = useReplica()
  const local = useReplicaState()
  useEffect(() => {
    let source: EventSource | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let projection: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source?.close()
      if (!navigator.onLine) { dispatch({ type: "connection", connected: false }); return }
      const connection = new EventSource(apiUrl("/api/events"))
      source = connection
      connection.addEventListener("message", (event) => {
        if (source !== connection) return
        const data = JSON.parse(event.data) as ServerEvent
        dispatch(data)
        if (["snapshot", "deleted", "settings", "projects"].includes(data.type) || (data.type === "thread" && !isRunning(data.thread))) {
          clearTimeout(projection)
          projection = setTimeout(() => { void replica?.pull().catch(() => {}) }, 300)
        }
      })
      connection.addEventListener("open", () => { if (source === connection && navigator.onLine) dispatch({ type: "connection", connected: true }) })
      connection.addEventListener("error", () => {
        if (source !== connection) return
        dispatch({ type: "connection", connected: false })
        // EventSource hides the status code, so ask separately.
        void fetch(apiUrl("/api/ping")).then((response) => {
          if (response.status === 401) dispatch({ type: "unauthorized" })
        }, () => {})
        // A non-200 reply (server still starting, proxy error) closes the source for good.
        if (connection.readyState === EventSource.CLOSED) {
          clearTimeout(retry)
          retry = setTimeout(connect, 1000)
        }
      })
    }
    const offline = () => { source?.close(); source = undefined; dispatch({ type: "connection", connected: false }) }
    window.addEventListener("offline", offline)
    window.addEventListener("online", connect)
    connect()
    return () => {
      window.removeEventListener("offline", offline)
      window.removeEventListener("online", connect)
      clearTimeout(retry)
      clearTimeout(projection)
      source?.close()
    }
  }, [replica])
  return useMemo(() => {
    if (!replica || state.unauthorized) return state
    const history = local.history
    const online = state.connected && state.loaded
    const baseThreads = online ? state.threads : history?.threads ?? state.threads
    const threads = Object.fromEntries(Object.values(baseThreads).map(thread => [thread.id, replica.overlayThread(thread)]))
    const projects = (online ? state.projects : history?.catalog.projects ?? state.projects).map(project => replica.overlayProject(project))
    const baseSettings = online ? state.settings : history?.catalog.settings ?? state.settings
    const settings = baseSettings ? { ...baseSettings, ...local.preferences } : undefined
    replica.setVisibleView(threads, projects, settings, state.settings)
    return { ...state, loaded: state.loaded || !!history, threads, projects, settings,
      ...(!online ? { approvals: {}, activity: {}, harnesses: [] } : {}) }
  }, [state, replica, local])
}

export { isRunning }
