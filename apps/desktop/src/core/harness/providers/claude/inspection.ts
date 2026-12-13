import { query, type Options, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { findExecutable } from "./executable.ts"

/** SDK control queries without sending a model prompt. */
export const inspectClaude = async <A>(options: Options, ask: (session: Query) => Promise<A>): Promise<A> => {
  const executable = options.pathToClaudeCodeExecutable ?? findExecutable("claude")
  if (!executable) throw new Error("Claude Code CLI nebylo nalezeno")
  const idle = Promise.withResolvers<void>()
  const abort = new AbortController()
  const session = query({
    // eslint-disable-next-line require-yield
    prompt: (async function*(): AsyncGenerator<SDKUserMessage> { await idle.promise })(),
    options: { settingSources: ["user", "project", "local"], ...options, pathToClaudeCodeExecutable: executable, abortController: abort }
  })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([ask(session), new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Claude neodpověděl včas")), 20_000)
    })])
  } finally {
    clearTimeout(timeout)
    idle.resolve()
    abort.abort()
    session.close()
    await session.return()
  }
}
