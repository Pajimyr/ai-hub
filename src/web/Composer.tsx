import { useRef, useState, type ReactNode, type RefObject } from "react"
import type { Attachment, IssueRef, HarnessId, Settings } from "../shared/schema.ts"
import { attachmentRef, pastedName, refAt, referencedNames } from "../shared/attachment-refs.ts"
import { AttachmentList } from "./AttachmentList.tsx"
import { RefText } from "./RefText.tsx"
import { Icon } from "./Icon.tsx"
import { SuggestMenu, type Suggestion } from "./SuggestMenu.tsx"
import { issueTrigger, matchCommands, matchIssues, replaceSlashCommand, slashTrigger, splitMentions } from "./triggers.ts"
import { useCommands } from "./useCommands.ts"
import { useIssues } from "./useIssues.ts"

interface Props {
  readonly threadId: string
  readonly provider: HarnessId
  readonly cwd: string
  readonly value: string
  readonly issues: ReadonlyArray<IssueRef>
  readonly attachments: ReadonlyArray<Attachment>
  readonly uploading: number
  readonly running: boolean
  readonly hasQueued: boolean
  readonly sendKey: Settings["sendKey"]
  /** Model, effort and permission chips, shown in the footer. */
  readonly chips: ReactNode
  readonly placeholder: string
  /** Why writing is not possible right now; the box is then locked. */
  readonly locked: string | undefined
  /** "#" offers issues of the folder's GitHub repository; a thread without a project has none. */
  readonly issuesEnabled: boolean
  readonly inputRef: RefObject<HTMLTextAreaElement | null>
  readonly onChange: (value: string) => void
  readonly onPickIssue: (issue: IssueRef) => void
  readonly onFiles: (files: ReadonlyArray<File>) => void
  readonly onRemoveFile: (id: string) => void
  readonly onSend: () => void
  readonly onStop: () => void
  readonly onError: (cause: unknown) => void
}

export function Composer({
  threadId,
  provider,
  cwd,
  value,
  issues,
  attachments,
  uploading,
  running,
  hasQueued,
  sendKey,
  chips,
  placeholder,
  locked,
  issuesEnabled,
  inputRef,
  onChange,
  onPickIssue,
  onFiles,
  onRemoveFile,
  onSend,
  onStop,
  onError
}: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(0)
  const [caret, setCaret] = useState(value.length)
  /** The draft for which the "/" menu was closed with Esc. */
  const [dismissed, setDismissed] = useState<string>()
  /** Position of a "#" the user closed the menu for; it stays plain text. */
  const [plainHash, setPlainHash] = useState<number>()
  const [dragging, setDragging] = useState(false)

  // "/" can introduce a command anywhere at the caret; dismissal only hides the menu.
  const slash = slashTrigger(value, caret)
  const typed = slash?.query
  const commandOpen = slash !== undefined && value !== dismissed
  const hash = issueTrigger(value, caret)
  const issueOpen = issuesEnabled && !commandOpen && hash !== undefined && hash.start !== plainHash
  const menuOpen = commandOpen || issueOpen

  const commands = useCommands(provider, cwd, commandOpen, onError)
  const issueList = useIssues(cwd, issueOpen)
  const commandMatches = commandOpen ? matchCommands(commands ?? [], typed ?? "") : []
  const issueMatches = issueOpen ? matchIssues(issueList?.issues ?? [], hash.query) : []

  const items: ReadonlyArray<Suggestion> = commandOpen
    ? commandMatches.map((c) => ({
      key: c.name,
      primary: `/${c.name}`,
      hint: c.argumentHint,
      description: c.description
    }))
    : issueMatches.map((i) => ({
      key: String(i.number),
      primary: `#${i.number}`,
      ...(i.state === "CLOSED" ? { hint: "uzavřené" } : {}),
      description: i.title
    }))
  const message = commandOpen
    ? commands === undefined
      ? "Načítám příkazy…"
      : items.length === 0 ? "Žádný takový příkaz." : undefined
    : issueList === undefined
    ? "Načítám issues…"
    : issueList.reason ?? (items.length === 0 ? "Žádné takové issue." : undefined)
  const index = Math.min(selected, Math.max(0, items.length - 1))

  const inline = referencedNames(value)
  const canSend = (value.trim() !== "" || attachments.length > 0) && uploading === 0 && !(running && hasQueued) && !locked

  const pick = (key: string) => {
    setSelected(0)
    if (commandOpen && slash) {
      const completed = replaceSlashCommand(value, slash.start, caret, key)
      onChange(completed.value)
      setCaret(completed.caret)
      setDismissed(undefined)
      // The controlled value is applied first, then the caret can move behind the reference.
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(completed.caret, completed.caret))
    } else {
      const issue = issueMatches.find((i) => String(i.number) === key)
      if (!issue || !hash) return
      const inserted = `#${issue.number} `
      onChange(value.slice(0, hash.start) + inserted + value.slice(caret).replace(/^ /, ""))
      onPickIssue({ number: issue.number, title: issue.title, url: issue.url })
      const next = hash.start + inserted.length
      setCaret(next)
      // The controlled value is applied first, then the caret can move behind the reference.
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(next, next))
    }
    inputRef.current?.focus()
  }

  return (
    <form
      className={`composer${dragging ? " dragging" : ""}${locked ? " locked" : ""}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSend()
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        onFiles([...event.dataTransfer.files])
      }}
    >
      {menuOpen && (
        <SuggestMenu
          label={commandOpen ? "Příkazy" : "Issues"}
          items={items}
          message={message}
          selected={index}
          onPick={pick}
        />
      )}
      {/* Pasted files are shown in the text; the list keeps the rest, and a pasted one whose reference was deleted. */}
      <AttachmentList threadId={threadId} attachments={attachments.filter((a) => !inline.has(a.name))} onRemove={onRemoveFile} />
      {uploading > 0 && <p className="empty" style={{ margin: "0 0 4px" }}>Nahrávám…</p>}
      <div className="editor">
        {/* A textarea cannot style parts of its text, so this copy behind it paints the highlights. */}
        <div ref={mirror} className="editor-mirror" aria-hidden="true">
          {splitMentions(value, issues).map((segment, at) =>
            segment.issue ? (
              // oxlint-disable-next-line react/no-array-index-key
              <mark key={at}>{segment.text}</mark>
            ) : (
              // oxlint-disable-next-line react/no-array-index-key
              <RefText key={at} text={segment.text} threadId={threadId} attachments={attachments} />
            )
          )}
          {"\n"}
        </div>
        <textarea
          ref={inputRef}
          aria-label="Zpráva"
          aria-controls={menuOpen ? "suggest-menu" : undefined}
          placeholder={locked ?? placeholder}
          disabled={locked !== undefined}
          rows={2}
          value={value}
          onChange={(event) => {
            setSelected(0)
            setCaret(event.target.selectionStart)
            // Deleting the dismissed "#" forgets the dismissal.
            if (plainHash !== undefined && event.target.value[plainHash] !== "#") setPlainHash(undefined)
            onChange(event.target.value)
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onScroll={(event) => {
            if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop
          }}
          onPaste={(event) => {
            const files = [...event.clipboardData.files]
            if (files.length === 0) return
            event.preventDefault()
            // A pasted image becomes a reference at the caret, under a name unique in this draft.
            const taken = new Set([...attachments.map((a) => a.name), ...inline])
            const named = files.map((file) => {
              if (!file.type.startsWith("image/")) return file
              const name = pastedName(taken, file.type)
              taken.add(name)
              return new File([file], name, { type: file.type, lastModified: file.lastModified })
            })
            const refs = named.filter((file) => file.type.startsWith("image/")).map((file) => attachmentRef(file.name))
            if (refs.length > 0) {
              const { selectionStart: start, selectionEnd: end } = event.currentTarget
              const before = value.slice(0, start)
              const inserted = `${before && !/\s$/.test(before) ? " " : ""}${refs.join(" ")} `
              const next = before + inserted + value.slice(end).replace(/^ /, "")
              const caretAt = start + inserted.length
              onChange(next)
              setCaret(caretAt)
              // The controlled value is applied first, then the caret can move behind the reference.
              requestAnimationFrame(() => inputRef.current?.setSelectionRange(caretAt, caretAt))
            }
            onFiles(named)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            // A reference is one piece: deleting into it removes it whole, together with its file.
            if ((event.key === "Backspace" || event.key === "Delete") && !event.ctrlKey && !event.altKey && !event.metaKey) {
              const box = event.currentTarget
              const ref = box.selectionStart === box.selectionEnd ? refAt(value, box.selectionStart, event.key === "Backspace") : undefined
              if (ref) {
                event.preventDefault()
                onChange(value.slice(0, ref.start) + value.slice(ref.end))
                setCaret(ref.start)
                requestAnimationFrame(() => inputRef.current?.setSelectionRange(ref.start, ref.start))
                const attachment = attachments.find((a) => a.name === ref.name)
                if (attachment) onRemoveFile(attachment.id)
                return
              }
            }
            if (menuOpen) {
              if (event.key === "Escape") {
                // Closes only the menu, not the running answer.
                event.preventDefault()
                event.stopPropagation()
                if (commandOpen) setDismissed(value)
                else setPlainHash(hash?.start)
                return
              }
              if (items.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault()
                const step = event.key === "ArrowDown" ? 1 : -1
                setSelected((index + step + items.length) % items.length)
                return
              }
              const item = items[index]
              // A fully typed command without arguments is sent straight away.
              const complete = commandOpen && item?.key === typed && !item?.hint
              if (item && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !complete))) {
                event.preventDefault()
                pick(item.key)
                return
              }
            }
            if (event.key !== "Enter") return
            const send = sendKey === "enter" ? !event.shiftKey : event.ctrlKey || event.metaKey
            if (!send) return
            event.preventDefault()
            if (canSend) onSend()
          }}
        />
      </div>
      <div className="cf">
        <button type="button" className="icon-btn" aria-label="Přiložit soubor" data-tip="Přiložit soubor" disabled={locked !== undefined} onClick={() => picker.current?.click()}>
          <Icon name="clip" />
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])])
            event.target.value = ""
          }}
        />
        <span className="grow" />
        {chips}
        {running && (
          <button type="button" className="send stop" aria-label="Přerušit" data-tip="Přerušit (Esc)" onClick={onStop}>
            <Icon name="stop" size="s" />
          </button>
        )}
        <button type="submit" className="send" aria-label={running ? "Zařadit" : "Odeslat"} data-tip={running ? "Zařadit do fronty" : "Odeslat zprávu"} disabled={!canSend}>
          <Icon name="up" />
        </button>
      </div>
    </form>
  )
}
