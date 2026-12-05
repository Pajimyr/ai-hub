"use client"

import dynamic from "next/dynamic"

// The workspace reads the URL hash, saved layout and viewport during its first
// render. Mount it in the browser so these values stay identical to the old UI.
const Workspace = dynamic(() => import("../web/Workspaces.tsx").then((module) => module.Workspaces), {
  ssr: false,
  loading: () => <p className="loading">Připojuji se k serveru…</p>
})

export default function Page() {
  return <Workspace />
}
