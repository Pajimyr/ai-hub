export interface UpdateState {
  supported: boolean
  currentVersion: string
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "error"
  version?: string
  percent?: number
  message?: string
  failedAction?: "check" | "download" | "install"
}
export interface DesktopUpdates {
  getState: () => Promise<UpdateState>
  check: () => Promise<UpdateState>
  download: () => Promise<UpdateState>
  install: () => Promise<UpdateState>
  subscribe: (listener: (state: UpdateState) => void) => () => void
}
declare global {
  interface Window {
    readonly aiHubDesktop?: {
      readonly updates: DesktopUpdates
      /** Opens a file mentioned in a thread; resolves to an error message or an empty string. */
      readonly files?: { readonly open: (cwd: string, path: string) => Promise<string> }
      /** Plain HTTP origin where this desktop app's own /api/webhooks/* routes are reachable, since
       *  the app itself is served over the non-network ai-hub:// scheme. Unset if the listener failed to start. */
      readonly webhookOrigin?: string
    }
  }
}
