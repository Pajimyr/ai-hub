import type { CodeToken } from "./highlight.ts"

/** Highlighted lines inside a `pre`, optionally numbered. */
export function CodeLines({ lines, numbers }: { readonly lines: ReadonlyArray<ReadonlyArray<CodeToken>>; readonly numbers?: ReadonlyArray<string> }) {
  return (
    <code>
      {lines.map((tokens, line) => (
        // oxlint-disable-next-line react/no-array-index-key
        <span key={line}>
          {numbers && <span className="line-number">{numbers[line]}</span>}
          {tokens.map((token) => (
            <span key={token.offset} style={{ color: `light-dark(${token.light}, ${token.dark})` }}>
              {token.content}
            </span>
          ))}
          {line < lines.length - 1 && "\n"}
        </span>
      ))}
    </code>
  )
}
