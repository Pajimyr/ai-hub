import type { WorkbenchRequest, WorkbenchResponse } from "../../shared/workbench.ts"
import { findFiles, grep, readWorkbenchFile, within, WorkbenchError, writeWorkbenchFile } from "./files.ts"
import { gitShow, gitStatus, listDirectory } from "./git.ts"
import { LspSessions } from "./lsp.ts"

export { WorkbenchError } from "./files.ts"

/**
 * Files and language servers of one machine. `roots` are the directories the workspace may use there,
 * the same ones its agents may work in.
 */
export class Workbench {
  private readonly lsp = new LspSessions()
  /** A session belongs to the workspace that opened it. */
  private readonly owners = new Map<string, string>()

  async handle(workspaceId: string, roots: readonly string[], request: WorkbenchRequest): Promise<WorkbenchResponse> {
    switch (request.op) {
      case "read":
        return { op: "read", file: await readWorkbenchFile(roots, request.root, request.path) }
      case "write":
        return { op: "write", ...(await writeWorkbenchFile(roots, request.root, request.path, request.content, request.version)) }
      case "files":
        return { op: "files", ...(await findFiles(roots, request.root, request.query, Math.min(Math.max(1, request.limit ?? 50), 500))) }
      case "grep":
        return { op: "grep", ...(await grep(roots, request.root, request.query, request)) }
      case "list":
        return { op: "list", ...(await listDirectory(roots, request.root, request.path)) }
      case "git-status":
        return { op: "git-status", ...(await gitStatus(roots, request.root)) }
      case "git-show":
        return { op: "git-show", ...(await gitShow(roots, request.root, request.path, request.ref)) }
      case "lsp-open": {
        const opened = this.lsp.open(within(roots, request.root), request.language)
        this.owners.set(opened.session, workspaceId)
        return { op: "lsp-open", ...opened }
      }
      case "lsp-send":
        this.own(workspaceId, request.session)
        this.lsp.send(request.session, request.messages)
        return { op: "lsp-send" }
      case "lsp-poll": {
        this.own(workspaceId, request.session)
        const result = await this.lsp.poll(request.session, request.wait)
        if (result.closed) this.owners.delete(request.session)
        return { op: "lsp-poll", ...result }
      }
      case "lsp-close":
        this.own(workspaceId, request.session)
        this.lsp.close(request.session)
        this.owners.delete(request.session)
        return { op: "lsp-close" }
    }
  }

  private own(workspaceId: string, session: string) {
    if (this.owners.get(session) !== workspaceId) throw new WorkbenchError(410, "LSP session skončila")
  }

  dispose() {
    this.lsp.dispose()
    this.owners.clear()
  }
}

/** Status for an error thrown by a workbench operation; anything unexpected is a bad request. */
export const workbenchStatus = (error: unknown) => (error instanceof WorkbenchError ? error.status : 400)
