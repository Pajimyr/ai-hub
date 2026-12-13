import { createRoot } from "react-dom/client"
import { EvoluProvider } from "./evolu/Provider.tsx"
import { MobileProfile } from "./evolu/MobileProfile.tsx"
import { Workspaces } from "./Workspaces.tsx"
import "./styles.css"
import "./attachments.css"
import "./sidebar.css"
import "./settings.css"
import "./harness.css"
import "./workspaces.css"
import "./implementer.css"
import "./browser.css"

createRoot(document.getElementById("root")!).render(location.pathname === "/mobile/app"
  ? <MobileProfile><Workspaces /></MobileProfile>
  : <EvoluProvider><Workspaces /></EvoluProvider>)
