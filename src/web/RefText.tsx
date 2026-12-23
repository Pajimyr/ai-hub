import { useState } from "react"
import { splitRefs, THUMB } from "../shared/attachment-refs.ts"
import type { Attachment } from "../shared/schema.ts"
import { attachmentUrl, PreviewDialog } from "./FilePreview.tsx"
import { Icon } from "./Icon.tsx"

const isImage = (attachment: Attachment | undefined) => !!attachment?.mime.startsWith("image/")

/**
 * Composer layer behind the textarea. It must keep every character exactly where the textarea has it,
 * so a reference only gets a background and the thumbnail is painted over its three spaces.
 */
export function RefText({ text, threadId, attachments }: { text: string; threadId: string; attachments: ReadonlyArray<Attachment> }) {
  return (
    <>
      {splitRefs(text).map((segment, at) => {
        if (segment.ref === undefined) {
          // oxlint-disable-next-line react/no-array-index-key
          return <span key={at}>{segment.text}</span>
        }
        const attachment = attachments.find((a) => a.name === segment.ref)
        return (
          // oxlint-disable-next-line react/no-array-index-key
          <mark key={at} className={`ref${attachment ? "" : " pending"}`}>
            <span
              className="ref-thumb"
              style={isImage(attachment) ? { backgroundImage: `url("${attachmentUrl(threadId, attachment!.id)}")` } : undefined}
            >
              {THUMB}
            </span>
            {segment.text.slice(THUMB.length)}
          </mark>
        )
      })}
    </>
  )
}

/** A sent message: references become chips with a thumbnail that open the file. */
export function RefChips({ text, threadId, attachments }: { text: string; threadId: string; attachments: ReadonlyArray<Attachment> }) {
  const [open, setOpen] = useState<Attachment>()
  return (
    <>
      {splitRefs(text).map((segment, at) => {
        if (segment.ref === undefined) return segment.text
        const attachment = attachments.find((a) => a.name === segment.ref)
        if (!attachment) return segment.ref
        return (
          <button
            // oxlint-disable-next-line react/no-array-index-key
            key={at}
            type="button"
            className="ref-chip"
            title={`Náhled ${attachment.name}`}
            onClick={() => setOpen(attachment)}
          >
            {isImage(attachment) ? <img src={attachmentUrl(threadId, attachment.id)} alt="" /> : <Icon name="clip" size="x" />}
            <span>{attachment.name}</span>
          </button>
        )
      })}
      {open && <PreviewDialog threadId={threadId} attachment={open} onClose={() => setOpen(undefined)} />}
    </>
  )
}
