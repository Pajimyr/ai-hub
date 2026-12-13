import { NonEmptyTrimmedString100, sqliteTrue } from "@evolu/common"
import { query, type useEvolu } from "../app.ts"
import type { UserId } from "../schema.ts"

type Database = ReturnType<typeof useEvolu>
export interface UserProfile {
  firstName: string
  lastName: string
  nickname: string
}
const profileValues = (profile: UserProfile) => ({
  firstName: NonEmptyTrimmedString100.orThrow(profile.firstName.trim()),
  lastName: NonEmptyTrimmedString100.orThrow(profile.lastName.trim()),
  nickname: NonEmptyTrimmedString100.orThrow(profile.nickname.trim())
})

export const userProfileQuery = (db: Database) => query(q => q.selectFrom("user")
  .select(["id", "firstName", "lastName", "nickname"])
  .where("ownerId", "=", db.appOwner.id)
  .where("isDeleted", "is not", sqliteTrue))

export const createUserProfile = (db: Database, profile: UserProfile) =>
  db.insert("user", profileValues(profile), { owner: db.appOwner })

export const updateUserProfile = (db: Database, id: UserId, profile: UserProfile) =>
  db.update("user", { id, ...profileValues(profile) }, { owner: db.appOwner })

export const createUserProfileAndWait = (db: Database, profile: UserProfile) =>
  new Promise<void>((resolve, reject) => {
    db.insert("user", profileValues(profile), { owner: db.appOwner, onSuccess: resolve, onError: reject })
  })
