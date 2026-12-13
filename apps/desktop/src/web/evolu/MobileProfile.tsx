import { useEffect, useState, type ReactNode } from "react"
import { UserProfileContext } from "./profile-context.ts"
import type { UserProfile } from "./services/userService.ts"

/** The companion uses the identity already open in Electron. */
export function MobileProfile({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<UserProfile>()
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/mobile/profile", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Otevři svůj účet v AI Hubu na počítači a zkus to znovu.")
      setProfile(await response.json() as UserProfile)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(String(cause))
    })
    return () => controller.abort()
  }, [])
  if (error) return <p className="loading" role="alert">{error}</p>
  if (!profile) return <p className="loading" role="status">Načítám účet…</p>
  return <UserProfileContext value={profile}>{children}</UserProfileContext>
}
