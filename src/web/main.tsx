import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { Workspaces } from "./Workspaces.tsx"
import "./workspaces.css"
import "./styles.css"
import "./attachments.css"
import "./sidebar.css"
import "./settings.css"

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Workspaces />
    </StrictMode>
  )
}
