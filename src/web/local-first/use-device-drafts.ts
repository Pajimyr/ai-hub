import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react"
import { useReplica, useReplicaState } from "./context.tsx"

type Drafts = Readonly<Record<string, string | undefined>>
export function useDeviceDrafts(): [Drafts, (update: SetStateAction<Drafts>) => void] {
  const replica = useReplica(), local = useReplicaState()
  const [drafts, setDrafts] = useState<Drafts>({})
  const value = useRef<Drafts>({})
  const owner = useRef("")
  const touched = useRef(new Set<string>())
  useEffect(() => {
    if (!replica || !local.ready) return
    if (owner.current !== local.ownerId) {
      const pending = owner.current ? {} : value.current
      if (owner.current) touched.current.clear()
      owner.current = local.ownerId
      value.current = { ...local.drafts, ...pending }
      setDrafts(value.current)
      for (const [id, text] of Object.entries(pending)) void replica.saveDraft(id, text ?? "").catch(() => {})
      return
    }
    // Query hydration can finish after the history view. Fill untouched fields
    // when it does, while keeping anything already typed in this window.
    const incoming = Object.fromEntries(Object.entries(local.drafts).filter(([id, text]) => !touched.current.has(id) && text !== value.current[id]))
    if (Object.keys(incoming).length) {
      value.current = { ...value.current, ...incoming }
      setDrafts(value.current)
    }
  }, [replica, local])
  const update = useCallback((next: SetStateAction<Drafts>) => {
    const previous = value.current
    value.current = typeof next === "function" ? next(previous) : next
    setDrafts(value.current)
    for (const [id, text] of Object.entries(value.current)) if (text !== previous[id]) { touched.current.add(id); void replica?.saveDraft(id, text ?? "").catch(() => {}) }
  }, [replica])
  return [drafts, update]
}
