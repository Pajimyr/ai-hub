import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import type { Activity, Attachment, Message, Part, ToolPart } from "../shared/schema.ts"
import { AttachmentList } from "./AttachmentList.tsx"
import { DuchIcon } from "./DuchIcon.tsx"
import { formatDuration, formatTokens } from "./format.ts"
import { Icon } from "./Icon.tsx"
import { ToolInspector } from "./ToolInspector.tsx"
import { splitMentions } from "./triggers.ts"

const components: Components = {
  code: ({ className, children }) => {
    if (className !== "language-diff") return <code className={className}>{children}</code>
    return <code className={className}>{String(children).replace(/\n$/, "").split("\n").map((line, index) => (
      // oxlint-disable-next-line react/no-array-index-key
      <span key={index} className={line.startsWith("+") ? "diff-add" : line.startsWith("-") ? "diff-remove" : "diff-line"}>{line}{"\n"}</span>
    ))}</code>
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // An auto-loaded image URL written by a model could leak data, so show a link instead.
  img: ({ src, alt }) => (
    <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer">
      [obrázek: {alt || "bez popisu"}]
    </a>
  )
}

const activityLabel: Record<Activity, string> = {
  waiting: "Čeká na odpověď",
  thinking: "Přemýšlí",
  working: "Pracuje",
  writing: "Píše"
}

const toolStatus: Record<ToolPart["status"], string> = {
  running: "běží",
  done: "",
  error: "chyba",
  denied: "odmítnuto",
  interrupted: "přerušeno"
}

type Kind = "read" | "edit" | "run" | "other"

const kindOf = (tool: ToolPart): Kind => {
  const name = tool.name.toLowerCase()
  if (/^(read|glob|grep|ls|search|websearch|webfetch|list|find|open)/.test(name)) return "read"
  if (/(edit|write|patch|notebook|replace)/.test(name)) return "edit"
  if (/(bash|shell|command|exec|run|terminal)/.test(name)) return "run"
  return "other"
}


/** Czech plural: 1 soubor, 2 až 4 soubory, jinak souborů. */
export const plural = (n: number, one: string, few: string, many: string) =>
  `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`

/** Compact counts for one stretch of work, without repeating activity prose. */
export const summarize = (tools: ReadonlyArray<ToolPart>): string => {
  const count = (kind: Kind) => tools.filter((t) => kindOf(t) === kind).length
  const parts = [
    count("read") > 0 ? plural(count("read"), "čtení", "čtení", "čtení") : undefined,
    count("edit") > 0 ? plural(count("edit"), "úprava", "úpravy", "úprav") : undefined,
    count("run") > 0 ? plural(count("run"), "příkaz", "příkazy", "příkazů") : undefined,
    count("other") > 0 ? plural(count("other"), "nástroj", "nástroje", "nástrojů") : undefined
  ].filter((p): p is string => p !== undefined)
  const text = parts.join(" · ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

type ToolSelect = (messageId: string, toolId: string, button: HTMLButtonElement) => void

function ToolRow({ tool, selected, onSelect }: { tool: ToolPart; selected: boolean; onSelect: (button: HTMLButtonElement) => void }) {
  return <button type="button" className={`tool-call tool-${tool.status}${selected ? " selected" : ""}`} aria-pressed={selected} onClick={event => onSelect(event.currentTarget)}>
    <Icon name={tool.status === "done" ? "check" : tool.status === "running" ? "clock" : "warn"} size="s" />
    <span className="tool-call-label"><b>{tool.name}</b><span>{tool.summary}</span></span>
    {toolStatus[tool.status] && <span className="time">{toolStatus[tool.status]}</span>}
    <span aria-hidden="true">↗</span>
  </button>
}

function ToolGroup({ tools, running, selected, onSelect }: { tools: ReadonlyArray<ToolPart>; running: boolean; selected?: string; onSelect: (toolId: string, button: HTMLButtonElement) => void }) {
  const [open, setOpen] = useState<boolean>()
  const shown = open ?? running
  const rows = tools.map(tool => <ToolRow key={tool.id} tool={tool} selected={selected === tool.id} onSelect={button => onSelect(tool.id, button)} />)
  if (tools.length === 1) return <div className="tool-calls">{rows}</div>
  return <div className={`group${shown ? " open" : ""}`}>
    <button type="button" className="gh" aria-expanded={shown} onClick={() => setOpen(!shown)}>
      <Icon name="chev-r" size="x" className="chev" /><span className="t">{summarize(tools)}</span>
    </button>
    {shown && <div className="gb">{rows}</div>}
  </div>
}

type Block = { readonly text: string } | { readonly tools: ReadonlyArray<ToolPart> }

/** Consecutive tool calls fold into one group; text stays between them. */
const blocksOf = (parts: ReadonlyArray<Part>): ReadonlyArray<Block> => {
  const blocks: Array<Block> = []
  for (const part of parts) {
    if (part.type === "text") {
      blocks.push({ text: part.text })
      continue
    }
    const last = blocks.at(-1)
    if (last && "tools" in last) blocks[blocks.length - 1] = { tools: [...last.tools, part] }
    else blocks.push({ tools: [part] })
  }
  return blocks
}

function LiveTimer({ since }: { readonly since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [])
  return <span className="time">{formatDuration(now - since)}</span>
}

const clock = new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit" })

const MessageView = memo(function MessageView({
  threadId,
  message, selectedTool, onSelect, onClose
}: {
  readonly threadId: string
  readonly message: Message
  readonly selectedTool?: string
  readonly onSelect: ToolSelect
  readonly onClose: () => void
}) {
  if (message.role === "user") {
    return (
      <article className="msg user">
        <span className="turn-label">TY<time>{clock.format(message.createdAt)}</time></span>
        <AttachmentList threadId={threadId} attachments={message.attachments ?? []} />
        {message.text && (
          <div className="bubble">
            {splitMentions(message.text, message.issues ?? []).map((segment, at) =>
              segment.issue ? (
                // oxlint-disable-next-line react/no-array-index-key
                <a key={at} className="mention" href={segment.issue.url} title={segment.issue.title} target="_blank" rel="noreferrer">
                  {segment.text}
                </a>
              ) : (
                segment.text
              )
            )}
          </div>
        )}
      </article>
    )
  }
  const streaming = message.status === "streaming"
  const parts = message.parts ?? [{ type: "text" as const, text: message.text }]
  const blocks = blocksOf(parts)
  const tool = parts.find((part): part is ToolPart => part.type === "tool" && part.id === selectedTool)
  return (
    <article className="msg asst">
      <span className="turn-label">{message.provider === "claude" ? "Claude" : message.provider === "codex" ? "Codex" : "Agent"}<time>{clock.format(message.createdAt)}</time></span>
      <div className={`assistant-split${tool ? " inspecting" : ""}`}><div className="assistant-stream">
      {/* Parts only ever get appended or replaced in place, so the index is a stable key. */}
      {blocks.map((block, index) =>
        "tools" in block ? (
          // oxlint-disable-next-line react/no-array-index-key
          <ToolGroup key={index} tools={block.tools} running={streaming && index === blocks.length - 1} selected={selectedTool} onSelect={(id, button) => onSelect(message.id, id, button)} />
        ) : (
          // oxlint-disable-next-line react/no-array-index-key
          <div key={index} className="markdown">
            <Markdown remarkPlugins={[remarkGfm]} components={components}>
              {block.text}
            </Markdown>
          </div>
        )
      )}
      </div>{tool && <ToolInspector key={tool.id} tool={tool} provider={message.provider} onClose={onClose} />}</div>
      {message.status === "error" && <p className="error">{message.error}</p>}
      {!streaming && (
        <div className={`msg-meta${message.status === "interrupted" ? " keep" : ""}`}>
          {message.status === "interrupted" && <span>přerušeno</span>}
          <button type="button" onClick={() => void navigator.clipboard?.writeText(message.text)}>
            Zkopírovat
          </button>
          <span>{clock.format(message.createdAt)}</span>
          {message.durationMs !== undefined && <span>{formatDuration(message.durationMs)}</span>}
          <span>
            {message.provider} · {message.model}
            {message.effort && ` · ${message.effort}`}
          </span>
          {/* Local commands like /context never call the model. */}
          {message.usage && message.usage.input + message.usage.output > 0 && (
            <span title={`z toho z cache: ${formatTokens(message.usage.cached)}`}>
              ↑ {formatTokens(message.usage.input)}
              {` · ↓ ${formatTokens(message.usage.output)}`} tokenů
            </span>
          )}
        </div>
      )}
    </article>
  )
})

function WorkingRow({ message, activity }: { readonly message: Message; readonly activity: Activity | undefined }) {
  return (
    <div className="status" role="status">
      <DuchIcon fast={activity === "thinking"} size={16} />
      <span className="shimmer">{activityLabel[activity ?? "waiting"]}…</span>
      {message.usage && message.usage.input + message.usage.output > 0 && (
        <span className="usage" title={`z toho z cache: ${formatTokens(message.usage.cached)}`}>
          ↑ {formatTokens(message.usage.input)} tokenů
        </span>
      )}
      <LiveTimer since={message.createdAt} />
    </div>
  )
}

interface Props {
  readonly threadId: string
  readonly queuedFiles: ReadonlyArray<Attachment> | undefined
  readonly messages: ReadonlyArray<Message>
  readonly activity: Activity | undefined
  /** The agent is waiting for a permission decision, which the tail shows instead. */
  readonly blocked: boolean
  readonly queued: string | undefined
  readonly onCancelQueued: () => void
  /** Room kept free at the bottom for the floating composer. */
  readonly bottom: number
  /** Rendered after the last message, e.g. a pending approval. */
  readonly tail?: ReactNode
}

export function Messages({ threadId, queuedFiles, messages, activity, blocked, queued, onCancelQueued, bottom, tail }: Props) {
  const [selection, setSelection] = useState<{ messageId: string; toolId: string }>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const onSelect = useCallback<ToolSelect>((messageId, toolId, button) => { trigger.current = button; setSelection({ messageId, toolId }) }, [])
  const onClose = useCallback(() => { setSelection(undefined); trigger.current?.focus() }, [])
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const count = messages.length
  const last = messages.at(-1)
  const sent = useRef("")

  // Follow the stream only while the reader is at the bottom. A newly sent
  // or queued message always scrolls into view.
  useLayoutEffect(() => {
    const latest = `${count}:${queued ?? ""}:${blocked}`
    if (latest !== sent.current) {
      sent.current = latest
      stick.current = true
    }
    const node = box.current
    if (node && stick.current) node.scrollTop = node.scrollHeight
  })

  return (
    <div
      className="tl"
      ref={box}
      style={{ paddingBottom: bottom + 16 }}
      onScroll={(event) => {
        const node = event.currentTarget
        stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
      }}
    >
      <div className="lane">
        {count === 0 && <p className="empty">Napiš první zprávu.</p>}
        {messages.map((message) => <MessageView key={message.id} threadId={threadId} message={message} selectedTool={selection?.messageId === message.id ? selection.toolId : undefined} onSelect={onSelect} onClose={onClose} />)}
        {last?.status === "streaming" && !blocked && <WorkingRow message={last} activity={activity} />}
        {tail}
        {last && last.status !== "streaming" && !blocked && queued === undefined && <div className="timeline-waiting"><span>ČEKÁ NA PROMPT</span><i aria-hidden="true" /></div>}
        {queued !== undefined && (
          <article className="msg user queued">
            <AttachmentList threadId={threadId} attachments={queuedFiles ?? []} />
            <div className="bubble">{queued}</div>
            <div className="msg-meta keep">
              <span>čeká na odeslání po dokončení odpovědi</span>
              <button type="button" onClick={onCancelQueued}>
                zrušit
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  )
}
