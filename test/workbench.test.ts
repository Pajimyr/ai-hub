import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import { CONFLICT, languageOf } from "../src/shared/workbench.ts"
import { Workbench } from "../src/server/workbench/index.ts"
import { fuzzyScore } from "../src/server/workbench/files.ts"
import { Framer, frame } from "../src/server/workbench/lsp.ts"

let root = ""
let outside = ""
const workbench = new Workbench()
const ask = (request: Parameters<Workbench["handle"]>[2]) => workbench.handle("ws", [root], request)

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "workbench-")))
  outside = await realpath(await mkdtemp(join(tmpdir(), "workbench-outside-")))
  await mkdir(join(root, "src"))
  await writeFile(join(root, "src", "math.ts"), "export const double = (value: number) => value * 2\n")
  await writeFile(join(root, "src", "main.ts"), 'import { double } from "./math"\nconsole.log(double(21))\n')
  await writeFile(join(root, "logo.png"), Buffer.from([0x89, 0x50, 0, 0, 1]))
  await writeFile(join(outside, "secret.txt"), "tajné")
  await symlink(join(outside, "secret.txt"), join(root, "escape.txt"))
})
afterAll(async () => {
  workbench.dispose()
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

it("reads a file with its language and version, and refuses anything outside the worker's directories", async () => {
  const read = await ask({ op: "read", root, path: "src/math.ts" })
  expect(read).toMatchObject({ op: "read", file: { path: join(root, "src", "math.ts"), language: "typescript", content: expect.stringContaining("double") } })
  expect(await ask({ op: "read", root, path: "logo.png" })).toMatchObject({ file: { unreadable: "binary", content: "" } })
  await expect(ask({ op: "read", root, path: join(outside, "secret.txt") })).rejects.toThrow("nemá přístup")
  // A symlink inside the root does not lead out of it.
  await expect(ask({ op: "read", root, path: "escape.txt" })).rejects.toThrow("nemá přístup")
  await expect(ask({ op: "read", root, path: "missing.ts" })).rejects.toThrow("neexistuje")
})

it("saves only over the version the editor loaded, so the agent's changes are never overwritten", async () => {
  const read = await ask({ op: "read", root, path: "src/main.ts" })
  if (read.op !== "read") throw new Error("read")
  const saved = await ask({ op: "write", root, path: "src/main.ts", content: "console.log(1)\n", version: read.file.version })
  expect(await readFile(join(root, "src", "main.ts"), "utf8")).toBe("console.log(1)\n")
  // The agent writes meanwhile; the editor still holds the old version.
  await writeFile(join(root, "src", "main.ts"), "console.log(2)\n")
  await expect(ask({ op: "write", root, path: "src/main.ts", content: "x", version: saved.op === "write" ? saved.version : "" })).rejects.toThrow(CONFLICT)
  expect(await readFile(join(root, "src", "main.ts"), "utf8")).toBe("console.log(2)\n")
  // A new file is created only when the editor knows it did not exist.
  await ask({ op: "write", root, path: "src/new.ts", content: "export {}\n", version: null })
  await expect(ask({ op: "write", root, path: "src/new.ts", content: "", version: null })).rejects.toThrow(CONFLICT)
})

it("finds files by a fuzzy name and text with ripgrep", async () => {
  expect(fuzzyScore("src/math.ts", "math")).toBeLessThan(fuzzyScore("src/main.ts", "mts")!)
  expect(fuzzyScore("src/math.ts", "xyz")).toBeUndefined()
  const files = await ask({ op: "files", root, query: "mth" })
  expect(files).toMatchObject({ op: "files", files: ["src/math.ts"] })
  const grep = await ask({ op: "grep", root, query: "value * 2" })
  expect(grep).toEqual({ op: "grep", truncated: false, matches: [{ path: "src/math.ts", line: 1, column: 42, text: "export const double = (value: number) => value * 2" }] })
  expect(await ask({ op: "grep", root, query: "DOUBLE\\(", regex: true, caseSensitive: true })).toMatchObject({ matches: [] })
})

it("frames JSON-RPC messages the way language servers expect", () => {
  const messages: string[] = []
  const framer = new Framer()
  const bytes = Buffer.concat([frame('{"a":"ž"}'), frame('{"b":2}')])
  // Split mid-header and mid-body, like a pipe can.
  framer.push(bytes.subarray(0, 7), (m) => messages.push(m))
  framer.push(bytes.subarray(7, 25), (m) => messages.push(m))
  framer.push(bytes.subarray(25), (m) => messages.push(m))
  expect(messages).toEqual(['{"a":"ž"}', '{"b":2}'])
  expect(languageOf("a/b/App.tsx")).toBe("typescriptreact")
  expect(languageOf("Dockerfile")).toBe("dockerfile")
})

const rpc = (id: number, method: string, params: unknown) => JSON.stringify({ jsonrpc: "2.0", id, method, params })

it("talks to the bundled TypeScript language server and finds a definition", async () => {
  const opened = await ask({ op: "lsp-open", root, language: "typescript" })
  if (opened.op !== "lsp-open") throw new Error("open")
  expect(opened.server).toBe("typescript")
  const until = async (id: number) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const polled = await ask({ op: "lsp-poll", session: opened.session, wait: 2000 })
      if (polled.op !== "lsp-poll") throw new Error("poll")
      const received = polled.messages.map((m) => JSON.parse(m) as { id?: number | string; method?: string; result?: unknown })
      // The server asks the editor too (configuration, registrations) and waits for the answer.
      const asked = received.filter((m) => m.method && m.id !== undefined)
      if (asked.length) await ask({ op: "lsp-send", session: opened.session, messages: asked.map((m) => JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "workspace/configuration" ? [] : null })) })
      const reply = received.find((m) => m.id === id && !m.method)
      if (reply) return reply.result
    }
    throw new Error(`no reply ${id}`)
  }
  await ask({ op: "lsp-send", session: opened.session, messages: [rpc(1, "initialize", { processId: null, rootUri: opened.rootUri, capabilities: {} })] })
  expect(await until(1)).toMatchObject({ capabilities: expect.objectContaining({ definitionProvider: expect.anything() }) })
  const uri = `${opened.rootUri}/src/main.ts`
  const text = 'import { double } from "./math"\nconsole.log(double(21))\n'
  await ask({ op: "lsp-send", session: opened.session, messages: [
    JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} }),
    JSON.stringify({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "typescript", version: 1, text } } }),
    rpc(2, "textDocument/definition", { textDocument: { uri }, position: { line: 1, character: 13 } })
  ] })
  const definition = await until(2) as { uri?: string; targetUri?: string }[] | { uri: string }
  expect(JSON.stringify(definition)).toContain("src/math.ts")
  // Another workspace cannot use the session.
  await expect(workbench.handle("other", [root], { op: "lsp-poll", session: opened.session, wait: 0 })).rejects.toThrow("skončila")
  await ask({ op: "lsp-close", session: opened.session })
  await expect(ask({ op: "lsp-open", root, language: "cobol" })).rejects.toThrow("není na workeru žádný LSP server")
}, 60_000)

it("serves the workbench from a worker beside its job queue, only for its workspaces", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "workbench-worker-")))
  await writeFile(join(dir, "note.md"), "# ahoj\n")
  const token = randomUUID()
  const env = { ...process.env }
  for (const key of ["AI_HUB_INSTALLATION", "AI_HUB_MYSQL_URL", "AI_HUB_PUBLIC_ORIGIN", "AI_HUB_HOST"]) delete env[key]
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], {
    env: { ...env, AI_HUB_URL: "", AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: token, AI_HUB_WORKER_DATA: join(dir, ".data"), AI_HUB_WORKER_ROOTS: dir, AI_HUB_WORKSPACES: "ws" },
    stdio: ["ignore", "pipe", "pipe"]
  })
  try {
    const base = await new Promise<string>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("worker did not start")), 15_000)
      child.stdout?.on("data", (data) => {
        const port = /listening on 127\.0\.0\.1:(\d+)/.exec(String(data))?.[1]
        if (port) { clearTimeout(timer); done(`http://127.0.0.1:${port}`) }
      })
    })
    const post = (body: unknown, auth: string = token) => fetch(`${base}/api/worker/workbench`, { method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify(body) })
    const ok = await post({ workspaceId: "ws", request: { op: "read", root: dir, path: "note.md" } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ file: { content: "# ahoj\n", language: "markdown" } })
    expect((await post({ workspaceId: "cizi", request: { op: "read", root: dir, path: "note.md" } })).status).toBe(403)
    expect((await post({ workspaceId: "ws", request: { op: "read", root: dir, path: "note.md" } }, "spatny")).status).toBe(401)
    expect((await post({ workspaceId: "ws", request: { op: "read", root: "/etc", path: "passwd" } })).status).toBe(403)
  } finally {
    const exit = once(child, "exit")
    child.kill("SIGTERM")
    await exit
    await rm(dir, { recursive: true, force: true })
  }
}, 30_000)

const run = (cwd: string, ...args: string[]) =>
  new Promise<void>((done, fail) => {
    const child = spawn("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } })
    child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`git ${args.join(" ")}: ${code}`))))
  })

it("lists a folder level for the tree: folders first, .git left out", async () => {
  const repo = await realpath(await mkdtemp(join(root, "tree-")))
  await mkdir(join(repo, ".git"))
  await mkdir(join(repo, "b-dir"))
  await writeFile(join(repo, "a.txt"), "a")
  await writeFile(join(repo, "c.txt"), "c")
  const listed = await ask({ op: "list", root, path: repo })
  expect(listed).toMatchObject({ op: "list", truncated: false })
  expect(listed.op === "list" && listed.entries.map((entry) => `${entry.type}:${entry.name}`)).toEqual(["dir:b-dir", "file:a.txt", "file:c.txt"])
  await expect(ask({ op: "list", root, path: outside })).rejects.toThrow("nemá přístup")
})

it("reports staged, unstaged and untracked files and shows a file as it is in HEAD or the index", async () => {
  const repo = await realpath(await mkdtemp(join(root, "repo-")))
  await run(repo, "init", "-q", "-b", "main")
  await mkdir(join(repo, "src"))
  await writeFile(join(repo, "src", "a.ts"), "one\ntwo\n")
  await writeFile(join(repo, "gone.ts"), "bye\n")
  await run(repo, "add", ".")
  await run(repo, "commit", "-q", "-m", "init")
  await writeFile(join(repo, "src", "a.ts"), "one\nTWO\n")
  await run(repo, "add", "src/a.ts")
  await writeFile(join(repo, "src", "a.ts"), "one\nTWO\nthree\n")
  await writeFile(join(repo, "new.ts"), "new\n")
  await rm(join(repo, "gone.ts"))

  const status = await ask({ op: "git-status", root: repo })
  expect(status).toMatchObject({ op: "git-status", top: repo, branch: "main" })
  const files = status.op === "git-status" ? status.files.map((file) => [file.path, file.staged, file.unstaged]) : []
  expect(files).toEqual(
    expect.arrayContaining([
      [join(repo, "src", "a.ts"), "M", "M"],
      [join(repo, "gone.ts"), " ", "D"],
      [join(repo, "new.ts"), "?", "?"]
    ])
  )
  expect(await ask({ op: "git-show", root: repo, path: "src/a.ts", ref: "HEAD" })).toEqual({ op: "git-show", content: "one\ntwo\n" })
  expect(await ask({ op: "git-show", root: repo, path: join(repo, "src", "a.ts"), ref: "index" })).toEqual({ op: "git-show", content: "one\nTWO\n" })
  // A new file has no base; a deleted one still has its old content.
  expect(await ask({ op: "git-show", root: repo, path: "new.ts", ref: "HEAD" })).toEqual({ op: "git-show", content: null })
  expect(await ask({ op: "git-show", root: repo, path: "gone.ts", ref: "HEAD" })).toEqual({ op: "git-show", content: "bye\n" })
  // Outside a repository there is nothing to report.
  expect(await ask({ op: "git-status", root })).toMatchObject({ op: "git-status", top: null, files: [] })
})
