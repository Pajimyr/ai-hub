These eight baselines cover the current Implementer UI on Linux, using the
isolated production backend fixture, 1280 × 840 desktop and 390 × 844 narrow
viewport. Capture with the Chromium version installed by this repository's
Playwright dependency.

The earlier baselines came from the Vite UI at `bc866b9`. They predated the
Implementer redesign already on `main` at `3e05275`. A fresh build of that main
commit confirmed the redesign independently before these baselines were
updated. The local-first change adds the Synchronizace settings entry and
keeps the existing conversation shell. Sidebar width follows main's 248 px
default.

Animated ghosts and the provider column in the model menu are masked because
animation frames and locally installed CLI status vary. Message-author time
columns are also masked. The selected Demo model and the remaining layout
are compared. Separate tests check the animation assets and PDF worker.

Run `npm run test:e2e`. Review intended visual changes before using
Playwright's `--update-snapshots` flag.
