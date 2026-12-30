import { Schema } from "effect"

/**
 * The file workbench next to a chat: open, edit and search files on the machine where the thread's
 * agent works, with language servers for definitions and references. Every operation travels as one
 * JSON request, so the Hub can forward it to a remote worker unchanged.
 */
export const WorkbenchRequest = Schema.Union([
  /** `path` is absolute or relative to `root`. */
  Schema.Struct({ op: Schema.Literal("read"), root: Schema.String, path: Schema.String }),
  /** `version` is what the editor loaded; a different one on disk means somebody else changed the file. */
  Schema.Struct({ op: Schema.Literal("write"), root: Schema.String, path: Schema.String, content: Schema.String, version: Schema.NullOr(Schema.String) }),
  Schema.Struct({ op: Schema.Literal("files"), root: Schema.String, query: Schema.String, limit: Schema.optionalKey(Schema.Number) }),
  Schema.Struct({
    op: Schema.Literal("grep"),
    root: Schema.String,
    query: Schema.String,
    regex: Schema.optionalKey(Schema.Boolean),
    caseSensitive: Schema.optionalKey(Schema.Boolean),
    limit: Schema.optionalKey(Schema.Number)
  }),
  /** One directory level of the project tree. */
  Schema.Struct({ op: Schema.Literal("list"), root: Schema.String, path: Schema.String }),
  /** Staged, unstaged and untracked files of the git repository containing `root`. */
  Schema.Struct({ op: Schema.Literal("git-status"), root: Schema.String }),
  /** A file as it is in HEAD or in the index: the base for showing its hunks. */
  Schema.Struct({ op: Schema.Literal("git-show"), root: Schema.String, path: Schema.String, ref: Schema.Literals(["HEAD", "index"]) }),
  /** Starts (or reuses) a language server for `language` with `root` as the workspace folder. */
  Schema.Struct({ op: Schema.Literal("lsp-open"), root: Schema.String, language: Schema.String }),
  /** Raw JSON-RPC messages from the editor to the server. */
  Schema.Struct({ op: Schema.Literal("lsp-send"), session: Schema.String, messages: Schema.Array(Schema.String) }),
  /** Waits up to `wait` ms for messages from the server. */
  Schema.Struct({ op: Schema.Literal("lsp-poll"), session: Schema.String, wait: Schema.optionalKey(Schema.Number) }),
  Schema.Struct({ op: Schema.Literal("lsp-close"), session: Schema.String })
])
export type WorkbenchRequest = typeof WorkbenchRequest.Type

export interface WorkbenchFile {
  /** Absolute, canonical path on the worker. */
  readonly path: string
  readonly content: string
  /** Changes whenever the file changes on disk; `null` for a file that does not exist yet. */
  readonly version: string | null
  readonly size: number
  readonly language: string | undefined
  /** Binary or too large to edit: `content` is empty. */
  readonly unreadable?: "binary" | "large"
}
export interface WorkbenchMatch {
  readonly path: string
  readonly line: number
  readonly column: number
  readonly text: string
}
export interface WorkbenchEntry {
  readonly name: string
  /** Absolute path on the worker. */
  readonly path: string
  readonly type: "file" | "dir"
}
/** Porcelain status letters (M, A, D, R, C, U, ?); a space means no change on that side. */
export interface WorkbenchGitFile {
  /** Absolute path on the worker. */
  readonly path: string
  readonly staged: string
  readonly unstaged: string
  /** Original path of a rename. */
  readonly from?: string
}
export interface WorkbenchGitStatus {
  /** `null` outside a git repository. */
  readonly top: string | null
  readonly branch: string | null
  readonly files: ReadonlyArray<WorkbenchGitFile>
  readonly truncated: boolean
}
export type WorkbenchResponse =
  | { readonly op: "read"; readonly file: WorkbenchFile }
  | { readonly op: "write"; readonly path: string; readonly version: string }
  | { readonly op: "files"; readonly files: ReadonlyArray<string>; readonly truncated: boolean }
  | { readonly op: "grep"; readonly matches: ReadonlyArray<WorkbenchMatch>; readonly truncated: boolean }
  | { readonly op: "list"; readonly entries: ReadonlyArray<WorkbenchEntry>; readonly truncated: boolean }
  | ({ readonly op: "git-status" } & WorkbenchGitStatus)
  /** `content` is `null` when the file is not in that revision (a new file). */
  | { readonly op: "git-show"; readonly content: string | null }
  | { readonly op: "lsp-open"; readonly session: string; readonly server: string; readonly rootUri: string }
  | { readonly op: "lsp-send" }
  | { readonly op: "lsp-poll"; readonly messages: ReadonlyArray<string>; readonly closed?: boolean; readonly error?: string }
  | { readonly op: "lsp-close" }

/** Written when the file on disk is not the version the editor loaded. */
export const CONFLICT = "Soubor se mezitím změnil na disku"

/** LSP language ids by file extension; also selects highlighting in the editor. */
const EXTENSIONS: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact",
  py: "python", pyi: "python",
  php: "php",
  rs: "rust",
  go: "go",
  c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp",
  css: "css", scss: "scss", less: "less",
  html: "html", htm: "html", vue: "vue",
  json: "json", jsonc: "jsonc",
  md: "markdown", mdx: "markdown",
  yaml: "yaml", yml: "yaml", toml: "toml",
  sh: "shellscript", bash: "shellscript", zsh: "shellscript",
  sql: "sql", java: "java", kt: "kotlin", swift: "swift", rb: "ruby", cs: "csharp", xml: "xml", svg: "xml"
}
export const languageOf = (path: string): string | undefined => {
  const name = path.split(/[/\\]/).at(-1) ?? ""
  if (name === "Dockerfile") return "dockerfile"
  if (name === "Makefile") return "makefile"
  const extension = name.includes(".") ? name.split(".").at(-1)!.toLowerCase() : ""
  return EXTENSIONS[extension]
}
