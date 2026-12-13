/** Undefined is the new-thread draft; existing thread IDs occupy separate slots. */
export function writeDraft(
  drafts: ReadonlyMap<string | undefined, string>,
  threadId: string | undefined,
  text: string,
) {
  const next = new Map(drafts)
  if (text) next.set(threadId, text)
  else next.delete(threadId)
  return next
}
