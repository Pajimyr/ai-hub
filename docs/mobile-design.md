# Native mobile experience

The mobile presentation follows the official T3 Code mobile source's workspace
library and floating composer patterns, while retaining AI Hub's violet accent,
original blue ghost mascot, Evolu identity, Czech copy and independent device-worker protocol.

References inspected before implementation:
- https://github.com/pingdotgg/t3code/blob/main/apps/mobile/src/components/ComposerSurface.tsx
- https://github.com/pingdotgg/t3code/blob/main/apps/mobile/src/features/layout/workspace/WorkspaceThreadSidebar.tsx

The restore screen keeps the mnemonic secure and the relay behind an advanced
control. The library separates search and workspace selection from conversations.
Compact library rows use one scoped message index and real activity timestamps when available. Previews strip Markdown syntax; the floating compose action stays clear of the last row. Drafts are held independently per thread, including the new-thread draft.

A thread fills the screen, with edge-swipe/back navigation, selectable native
Markdown, horizontally scrolling code, and a pinned expanding composer. Reading
older messages suppresses automatic scrolling; the latest-message control restores
following. Profile, worker credentials, and provider/model/project controls live in
separate sheets. Worker polling stays mounted while navigating within a workspace,
so returning to the library doesn't interrupt approval/receipt ingestion.

Light/dark colors follow the system. Glass uses the existing iOS availability and
Reduce Transparency checks, with an opaque surface fallback. SF Symbols have text
fallbacks on other platforms. No new account, Electron pairing, persistent message
database, or worker credential migration is introduced.

## Device review still required

This Linux host has no registered simulator or emulator. An iOS export verifies
bundling, not native appearance. On a small iPhone, review restore with the keyboard,
long thread titles, large text, light/dark mode, Reduce Transparency, edge back,
multiline composer, code selection, disconnected worker, approval and stop states.
Use synthetic credentials for execution testing; don't alter the real worker.
