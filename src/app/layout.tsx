import type { Metadata } from "next"
import type { ReactNode } from "react"
import "../web/styles.css"
import "../web/attachments.css"
import "../web/sidebar.css"
import "../web/settings.css"
import "../web/harness.css"
import "../web/workspaces.css"
import "../web/implementer.css"
import "../web/browser.css"

export const metadata: Metadata = {
  title: "ai-hub",
  icons: { icon: "data:," }
}

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="cs">
      <body><div id="root">{children}</div></body>
    </html>
  )
}
