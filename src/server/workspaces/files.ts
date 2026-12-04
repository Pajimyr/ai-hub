import { existsSync, realpathSync } from "node:fs"
import { dirname, resolve, sep } from "node:path"

/** Resolve existing ancestors before creating anything; a symlink is not an allowed root escape. */
export const workerDirectory = (input: string, roots: readonly string[]) => {
  const cwd = resolve(input)
  const allowed = roots.map((root) => realpathSync(resolve(root)))
  let ancestor = cwd
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor)
  const suffix = cwd.slice(ancestor.length).replace(/^[/\\]/, "")
  const canonical = resolve(realpathSync(ancestor), suffix)
  if (
    !allowed.some(
      (root) => canonical === root || canonical.startsWith(root.endsWith(sep) ? root : root + sep)
    )
  )
    throw new Error("Workspace nemá přístup k tomuto adresáři")
  return canonical
}
