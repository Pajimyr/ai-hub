import { Icon } from "./Icon.tsx"
import { WorkspaceSurface } from "./WorkspaceSettings.tsx"
import { AutomationCanvas } from "./workspace/AutomationCanvas.tsx"

export function AutomationPage({ workspace, dirty, onDirtyChange, onBack }: {
  workspace: string
  dirty: boolean
  onDirtyChange: (dirty: boolean) => void
  onBack: () => void
}) {
  return (
    <section className="automation-page" aria-labelledby="automation-title">
      <header className="automation-heading">
        <button type="button" className="btn" onClick={onBack}>
          <Icon name="back" size="s" /> Dashboard
        </button>
        <div>
          <h1 id="automation-title">Automatizace</h1>
          <p>{workspace}</p>
        </div>
      </header>
      <WorkspaceSurface onClose={onBack} onDirtyChange={onDirtyChange}>
        <AutomationCanvas dirty={dirty} />
      </WorkspaceSurface>
    </section>
  )
}
