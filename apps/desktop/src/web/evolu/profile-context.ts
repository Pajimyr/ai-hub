import { createContext } from "react"
import type { UserProfile } from "./services/userService.ts"
export const UserProfileContext = createContext<UserProfile | undefined>(undefined)
