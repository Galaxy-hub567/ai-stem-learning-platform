import ServerConnectionDrawer from './ServerConnectionDrawer'
import { WorkspaceContext, type Workspace } from './ui'
import type { ServerHealthInfo } from './api'

// Keep the drawer's workspace provider (ui -> MathText -> KaTeX) off the welcome path.
export default function ServerPanel({
  workspace, health, signedIn, onServerChanged, onClose,
}: {
  workspace: Workspace
  health: ServerHealthInfo | null
  signedIn: boolean
  onServerChanged: () => void
  onClose: () => void
}) {
  return (
    <WorkspaceContext.Provider value={workspace}>
      <ServerConnectionDrawer
        open
        onOpenChange={(next) => !next && onClose()}
        health={health}
        signedIn={signedIn}
        onServerChanged={onServerChanged}
      />
    </WorkspaceContext.Provider>
  )
}
