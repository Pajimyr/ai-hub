import { sha256 } from "./local-first/verify.ts"
import { activeReplica } from "./local-first/replica.ts"
import type { HarnessAction, HarnessActionResult, HarnessSection, HarnessView } from "../shared/harness.ts"
import { apiUrl, workspaceId } from "./workspace-api.ts"
import type {
  Attachment,
  CommandInfo,
  Decision,
  FolderListing,
  IssueList,
  IssueRef,
  Project,
  HarnessId,
  Settings,
  Thread,
  UpdateProjectBody,
  UpdateThreadBody,
} from "../shared/schema.ts";

const read = async <A>(response: Response): Promise<A> => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Chyba ${response.status}`);
  return data as A;
};

const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () =>
      resolve(String(reader.result).split(",")[1] ?? ""),
    );
    reader.addEventListener("error", () =>
      reject(new Error(`Soubor ${file.name} nejde přečíst`)),
    );
    reader.readAsDataURL(file);
  });

const get = async <A>(url: string, params: Record<string, string>) =>
  read<A>(await fetch(apiUrl(`${url}?${new URLSearchParams(params)}`)))

const request = async <A>(method: string, url: string, body: unknown = {}): Promise<A> => {
  const response = await fetch(apiUrl(url), {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return read<A>(response);
};

export const api = {
  harnessView: (id: string, section: HarnessSection = "summary", sessionId?: string) =>
    get<HarnessView>(`/api/threads/${id}/harness`, { section, ...(sessionId ? { sessionId } : {}) }),
  harnessAction: (id: string, action: HarnessAction) => request<HarnessActionResult>("POST", `/api/threads/${id}/harness`, action),
  createThread: (
    projectId: string | undefined,
    provider: HarnessId,
    model: string,
  ) =>
    request<Thread>("POST", "/api/threads", {
      ...(projectId ? { projectId } : {}),
      provider,
      model,
    }),
  createProject: (path: string) =>
    request<Project>("POST", "/api/projects", { path }),
  updateProject: (id: string, patch: UpdateProjectBody) => {
    const replica = activeReplica(), project = replica?.visibleProjects.find(p => p.id === id)
    if (replica && project && patch.path === undefined) return replica.updateProject(project, patch)
    return request("PATCH", `/api/projects/${id}`, patch)
  },
  removeProject: (id: string) => request("DELETE", `/api/projects/${id}`),
  folders: (path: string, hidden: boolean) =>
    get<FolderListing>("/api/folders", { path, hidden: hidden ? "1" : "0" }),
  issues: (cwd: string) => get<IssueList>("/api/issues", { cwd }),
  updateThread: (id: string, patch: UpdateThreadBody) => {
    const replica = activeReplica(), thread = replica?.visibleThreads[id]
    const personal = ["title", "pinned", "before", "settled", "snoozeUntil", "visited", "restore"]
    if (replica && thread && Object.keys(patch).every(key => personal.includes(key))) return replica.updateThread(thread, patch, Object.values(replica.visibleThreads))
    return request("PATCH", `/api/threads/${id}`, patch)
  },
  deleteThread: (id: string) => request("DELETE", `/api/threads/${id}`),
  send: async (id: string, text: string, attachments: ReadonlyArray<string>, issues: ReadonlyArray<IssueRef>) => {
    const replica = activeReplica()
    const body = { text, attachments, issues, ...(localStorage.getItem(`ai-hub.worker.${workspaceId()}`) ? { workerId: localStorage.getItem(`ai-hub.worker.${workspaceId()}`) } : {}) }
    const key = `ai-hub.delivery.${replica?.scope ?? workspaceId()}:${id}`
    const fingerprint = await sha256(JSON.stringify(body))
    let pending: { fingerprint: string; requestId: string } | undefined
    try { pending = JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined } catch { /* Invalid local entry is replaced. */ }
    const requestId = pending?.fingerprint === fingerprint ? pending.requestId : crypto.randomUUID()
    localStorage.setItem(key, JSON.stringify({ fingerprint, requestId }))
    // Retry an uncertain HTTP delivery with the same key. This is never an
    // offline execution queue, and it is never synchronized to another device.
    const result = await request("POST", `/api/threads/${id}/messages`, { ...body, requestId })
    try { if (JSON.parse(localStorage.getItem(key) ?? "null")?.requestId === requestId) localStorage.removeItem(key) } catch { /* Leave uncertain delivery state intact. */ }
    const thread = replica?.visibleThreads[id]
    if (replica && thread && (thread.settledAt !== undefined || thread.snoozedUntil !== undefined)) await replica.updateThread(thread, { settled: false, snoozeUntil: null }, Object.values(replica.visibleThreads))
    return result
  },
  upload: async (id: string, file: File) =>
    request<Attachment>("POST", `/api/threads/${id}/attachments`, {
      name: file.name,
      data: await base64(file),
    }),
  commands: (provider: HarnessId, cwd: string) =>
    get<ReadonlyArray<CommandInfo>>("/api/commands", { provider, cwd }),
  interrupt: (id: string) => request("POST", `/api/threads/${id}/interrupt`),
  decide: (threadId: string, approvalId: string, decision: Decision) =>
    request(
      "POST",
      `/api/threads/${threadId}/approvals/${approvalId}`,
      decision,
    ),
  saveSettings: async (settings: Settings) => {
    const replica = activeReplica()
    if (!replica) return request("PUT", "/api/settings", settings)
    const before = replica.visibleSettings, server = replica.serverSettings
    if (before && server && (settings.systemPrompt !== before.systemPrompt || settings.defaultMode !== before.defaultMode)) {
      await request("PUT", "/api/settings", { ...server, systemPrompt: settings.systemPrompt, defaultMode: settings.defaultMode })
    }
    await replica.savePreferences(settings)
  },
};
