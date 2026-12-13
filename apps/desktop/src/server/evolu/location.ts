import { basename, dirname, join, relative, resolve } from "node:path"
export const storageLocation = (directory: string) => {
  directory = resolve(directory)
  const root = basename(dirname(directory)) === "workspaces" ? dirname(dirname(directory)) : directory
  return { root, directory: join(root, "evolu"), scope: relative(root, directory) || "local" }
}
