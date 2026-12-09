The current baselines were reviewed and refreshed for v0.8.0, including the simpler composer and right-aligned model controls. Message timestamps are masked so captures remain stable across runs.

The initial eight baselines were captured from the original Vite UI at `bc866b9`,
using the restored real backend with the same isolated seed data as the Next.js tests (Linux, Chrome,
1280 × 840 desktop and 390 × 844 narrow viewport).

The deleted shared helpers were restored from `1815fa1^` to run the old UI.
Only the old development proxy's match was narrowed to `/api/` so it would not
intercept the source module `/api.ts`. Component rendering and CSS were unchanged.

Animated ghosts are masked because SMIL frames vary with capture timing.
The provider column in the model menu is masked because CLI installation status
depends on the machine. The selected Demo model and the rest of the menu are compared.
The browser tests separately check both animation assets and their durations.

Run `npm run test:e2e` to compare the Next.js production build with the current baselines.
Review intentional visual changes before updating them with Playwright's
`--update-snapshots` flag.
