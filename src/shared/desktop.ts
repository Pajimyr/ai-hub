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
    readonly aiHubDesktop?: { readonly updates: DesktopUpdates }
  }
}
