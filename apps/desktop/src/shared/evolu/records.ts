import { sha256 } from "@noble/hashes/sha2.js"
import { Json, uint8ArrayToBase64Url } from "@evolu/common"
import { storageSchema } from "./storageSchema.ts"

/** Stable IDs and payload encoding shared by Node and the native mobile replica. */
export const storageRecordId = (table: keyof typeof storageSchema, key: string) => storageSchema[table].id.orThrow(
  uint8ArrayToBase64Url(sha256(new TextEncoder().encode(`${table}:${key}`)).subarray(0, 16)))
export const storageJson = (value: unknown) => Json.orThrow(JSON.stringify(value))
