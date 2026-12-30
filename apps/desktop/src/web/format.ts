import type { Thread, Usage } from "../shared/schema.ts"

export const formatDuration = (ms: number): string => {
  const seconds = Math.max(0, ms) / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)} min ${total % 60} s`
}

export const formatTokens = (count: number): string => count >= 1_000_000 ? `${(count / 1_000_000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })}M` : count >= 1_000 ? `${(count / 1_000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })}k` : count.toLocaleString("cs-CZ")

export const sumUsage = (thread: Thread): Usage =>
  thread.messages.reduce<Usage>(
    (sum, m) => ({
      input: sum.input + (m.usage?.input ?? 0),
      cached: sum.cached + (m.usage?.cached ?? 0),
      output: sum.output + (m.usage?.output ?? 0)
    }),
    { input: 0, cached: 0, output: 0 }
  )

export const formatRelativeTime = (time: number) => {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000))
  return minutes < 1 ? "teď" : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`
}

const UNITS = ["B", "kB", "MB", "GB", "TB"]
/** Decimal units like dstat; one decimal below 10 so small rates stay readable. */
export const formatBytes = (bytes: number): string => {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit++
  }
  return `${value.toLocaleString("cs-CZ", { maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0 })} ${UNITS[unit]}`
}
