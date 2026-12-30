// The ghost drawn by the user; its SMIL timeline is one 11 s loop.
const calm = "/generated/duch.svg"
/** The same loop played twice as fast, for thinking. */
const thinking = "/generated/duch-thinking.svg"

export function DuchIcon({ fast, size, label }: { readonly fast: boolean; readonly size: number; readonly label?: string }) {
  return <img className="duch" src={fast ? thinking : calm} height={size} width={size} alt={label ?? ""} />
}
