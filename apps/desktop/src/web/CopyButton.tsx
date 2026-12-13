import { useEffect, useState } from "react"
import { Icon } from "./Icon.tsx"

export function CopyButton({ text }: { readonly text: () => string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const label = copied ? "Zkopírováno" : "Zkopírovat"
  return (
    <button
      type="button"
      className="copy"
      aria-label={label}
      title={label}
      onClick={() => void navigator.clipboard?.writeText(text()).then(() => setCopied(true))}
    >
      <Icon name={copied ? "check" : "copy"} size="s" />
    </button>
  )
}
