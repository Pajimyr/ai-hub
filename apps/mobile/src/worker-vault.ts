import * as SecureStore from "expo-secure-store"
import { CredentialQueue } from "./credential-queue"

export const workerStorageKey = (accountId: string) => `ai-hub.mobile.worker.${accountId}`
export const workerStorageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const queue = new CredentialQueue()
export const workerVaultGeneration = () => queue.generation
export const saveWorkerCredentials = (accountId: string, value: string, generation: number) => queue.save(generation,
  () => SecureStore.setItemAsync(workerStorageKey(accountId), value, workerStorageOptions))
export const forgetWorkerCredentials = (accountId: string) => queue.forget(
  () => SecureStore.deleteItemAsync(workerStorageKey(accountId), workerStorageOptions))
