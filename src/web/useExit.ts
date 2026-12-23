import { useEffect, useState } from "react"

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Keeps the last shown value around for `ms` after it goes away, so the element can play a
 * close animation before it unmounts. Returns the value to render and whether it is closing.
 */
export function useExit<T>(value: T | undefined, ms = 200): readonly [T | undefined, boolean] {
  const [kept, setKept] = useState(value)
  if (value !== undefined && value !== kept) setKept(value)
  useEffect(() => {
    if (value !== undefined || kept === undefined) return
    const timer = setTimeout(() => setKept(undefined), reducedMotion() ? 0 : ms)
    return () => clearTimeout(timer)
  }, [value, kept, ms])
  return [value ?? kept, value === undefined && kept !== undefined]
}
