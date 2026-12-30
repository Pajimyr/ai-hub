import * as SecureStore from "expo-secure-store"
import { parseConnections, type StoredConnection } from "./connection-store"
import { CredentialQueue } from "./credential-queue"

export const workerStorageKey = (accountId: string) => `ai-hub.mobile.worker.${accountId}`
export const workerStorageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const queue = new CredentialQueue()
export const workerVaultGeneration = () => queue.generation
export const loadWorkerCredentials = async (accountId: string, workspaceId: string) =>
  parseConnections(await SecureStore.getItemAsync(workerStorageKey(accountId), workerStorageOptions)).connections[workspaceId] ?? null
export const saveWorkerCredentials = (accountId: string, value: string, generation: number) => queue.save(generation, async () => {
  const saved = JSON.parse(value) as StoredConnection
  const vault = parseConnections(await SecureStore.getItemAsync(workerStorageKey(accountId), workerStorageOptions))
  vault.connections[saved.workspaceId] = saved
  await SecureStore.setItemAsync(workerStorageKey(accountId), JSON.stringify(vault), workerStorageOptions)
})
export const forgetWorkerCredentials = (accountId: string, workspaceId?: string) => queue.forget(async () => {
  if (workspaceId === undefined) return SecureStore.deleteItemAsync(workerStorageKey(accountId), workerStorageOptions)
  const vault = parseConnections(await SecureStore.getItemAsync(workerStorageKey(accountId), workerStorageOptions))
  delete vault.connections[workspaceId]
  await SecureStore.setItemAsync(workerStorageKey(accountId), JSON.stringify(vault), workerStorageOptions)
})
