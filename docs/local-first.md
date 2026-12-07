# Local history, personal metadata, and device sync

ai-hub keeps a browser-local SQLite replica of signed conversation history and personal metadata. Evolu encrypts and synchronizes the replica between a user's paired devices. The original backend still owns conversations, authentication, workspace authorization, and every agent operation. Turning on sync does not move a running process or provider session to another device.

This guide describes [the shared export format](../src/shared/local-first.ts), [the backend projection](../src/server/local-first.ts), and [the browser replica](../src/web/local-first/replica.ts). The [Evolu research note](research/evolu.md) records upstream API and security findings. The production web shell and worker/WASM assets are cached for offline reload after a successful online visit. API responses and attachment bodies are never stored in that cache.

## Architecture and ownership

```mermaid
flowchart LR
  SQL["Source SQL: MySQL self-hosted / SQLite local installation"] --> Runtime["Effect backend + authorized workers"]
  Runtime -->|"on-demand signed export"| Browser["Browser SQLite / Evolu"]
  Browser <-->|"encrypted changes over WSS"| Relay["Private Evolu relay / persistent SQLite"]
  Relay <-->|"same owner, account, workspace"| Device["Paired device / browser SQLite"]
  Browser -->|"authenticated HTTP commands when online"| Runtime
```

| Data or operation | Authority and persistence | Replica behavior |
| --- | --- | --- |
| Conversation messages and backend thread records | Backend Store in source SQL | Read signed, hash-checked history. Streaming messages are excluded. |
| Thread title and personal organizing state | User's per-account and per-workspace Evolu owner | Local overlays sync across that user's paired devices. Existing server metadata supplies defaults. |
| Project name, pin, archive metadata | Personal Evolu overlay over a backend project | Sync logical metadata. Project creation/deletion and path changes still call the backend. |
| Theme, palette, send key, default provider/model/effort | Personal Evolu preferences | Sync these six preference keys. |
| Default execution mode and system prompt | Backend configuration | A projected mode is a read-only snapshot; personal preferences cannot set it. The prompt is blank in the projection. Updating either uses the live backend. |
| Composer draft text | Local Evolu `_draft` table | Device-local. Never syncs and never submits automatically. |
| Attachment bytes, preview generation, repository files | Original backend or worker | Only attachment descriptors appear in history. Files remain online-only. |
| SDK sessions, process state, approvals, live activity, provider credentials | Effect runtime, backend, and workers | No runtime state ingestion through Evolu. Reconnect uses the live API/SSE stream. |
| Workspace members, permissions, invitations, worker admission, pipelines | Authenticated backend | Offline shell data grants no authority. Each command requires live authorization. |
| MCP and skill installation | Execution server or worker | A signed metadata catalog is available for inspection; it does not install or activate anything. |
| Projection signing identity and revision bookkeeping | Installation-scoped source SQL document `local-first.json` | Public SPKI pin and accepted revision high-water stay in browser storage. |

In a self-hosted installation, MySQL remains required. Browser SQLite/Evolu is a separate client store, not a MySQL fallback. Local installations can keep using the backend's own SQLite store. A standalone worker retains its own runtime storage rules. Standalone tracing excludes previous `dist/` output and checkout Git metadata. The packager also removes those roots and `.env*` files so repeated builds cannot recursively embed old bundles or publish checkout credentials. Provide runtime deployment variables outside the published bundle. The local-first export does not change any of these modes. [Database implementation](../src/server/database.ts)

The server has no Evolu mutation listener that converts replicated rows into agent actions. A synced record cannot send a prompt, approve a tool, change a backend path, or launch a worker. Online sends, interrupts, uploads, harness commands, and approvals still call the original backend. No process migration or offline runtime command queue exists.

## Signed history replay

`GET /api/local-first` returns a complete current projection for the authenticated account and selected workspace with `Cache-Control: no-store`. The backend captures and commits a source checkpoint under the same Store lock, then flushes queued MySQL writes before releasing the signed revision. It never signs an SSE snapshot that might differ from the committed checkpoint. It checks workspace membership around the asynchronous export. This is an on-demand replay migration, not a destructive cutover.

The response contains:

* The installation's base64 Ed25519 SPKI public key.
* A manifest payload string and its signature over those exact UTF-8 bytes.
* Content-addressed JSON objects. The manifest authenticates the SHA-256 digest of each current thread and the catalog.
* An optional sanitized default relay URL.

The signed manifest binds the version, installation ID, workspace ID, account ID, issued revision, thread digests, and catalog digest. Unchanged content reuses a revision and object digests. A changed scope increments durable bookkeeping and chooses `issuedAt = max(now, previous issuedAt + 1)`. A clock rollback or ordinary process restart therefore does not rewind new revisions when the signing state is retained.

The browser verifies the signature, exact scope and key, object hashes, thread IDs, and exclusion of runtime session fields. It imports the immutable objects in chunks of 48,000 JavaScript string characters, using deterministic IDs from the content digest and chunk number. It writes the manifest only after its local chunk writes commit. This keeps individual mutations bounded; it is not a distributed transaction.

Receiving devices may see a manifest before some referenced chunks, or incomplete rows before other columns. They reconstruct and hash each object and accept a manifest only when all referenced objects verify. They retain the last complete verified view while partial sync catches up. The high-water revision advances only after successful full verification. Client timestamps or an unverified `issued` column do not establish history authenticity. [Verification](../src/web/local-first/verify.ts), [schema](../src/web/local-first/schema.ts)

Repeated imports use the same content/chunk and manifest IDs. Reopening or retrying after an interrupted import reuses committed chunks. Concurrent devices importing the same export converge on the same logical records; concurrent writes can still add duplicate CRDT history. Current import code serializes a device's network pulls, but does not provide a global distributed import transaction. The visible result, rather than a unique count of historical mutations, is the idempotency guarantee.

The export preserves the authoritative source records. It never removes conversation rows after copying them to Evolu. Existing legacy JSON-to-SQL and SQLite-to-MySQL migrations have their own source-file retirement behavior; this guide's preservation guarantee applies to projection replay. Back up the installation before running any separate storage migration.

## Trust, replay limits, and revocation

On the first successful online export, the browser pins the SPKI public key together with the installation/account/workspace binding. This is trust on first use over the existing authenticated connection. The first export supplies its own key; a valid signature alone cannot establish that the first server is the intended server. Use the correct HTTPS origin and verify server identity through the operator when pairing or recovering after an identity change.

Later exports must match that exact key and binding. A different signing key or explicit 401/403/404 response is an error, not an offline fallback. Ordinary network failure can reopen the already pinned scope. Clearing browser state loses the pin. Identity restore JSON requires the same binding already established on the target device; it does not bypass login or authorize another workspace.

The browser keeps the greatest fully verified `issuedAt` in localStorage. It rejects older exports across reloads while that state remains. This high-water is durable browser bookkeeping, not a hardware monotonic counter. Clearing storage, restoring an old profile backup, or local profile tampering can rewind it. The recovery JSON does not contain this high-water. A fresh device can accept an old correctly signed revision, and a relay can withhold newer data. Signature verification proves source and integrity, not global freshness or completeness.

Restoring an old source SQL backup also restores old signing/revision bookkeeping. Existing clients may reject its exports until the operator restores a consistent newer backup or explicitly coordinates trust recovery. Even if a restored server produces a revision greater than some clients' floors, its source content may still be old. Retaining a key and advancing a number is not proof that missing source history recovered. Do not silently clear pins or high-water records to make a restored installation appear healthy.

Workspace access is still enforced online. Revoking membership prevents new authorized server reads and commands, but cannot revoke knowledge already copied to a browser, relay, or backup. A removed user can retain their previously downloaded history and owner credentials. Clearing the local UI after a server rejection does not remotely erase those copies. There is no retroactive revoked-read guarantee.

Each user pairs their own devices for one account/workspace. Do not give the same owner recovery JSON to several people and claim workspace RBAC protects that owner's data. A writable owner secret grants the owner's replicated write capability. Membership rows inside encrypted data cannot reduce it. A compromised holder can also change personal metadata; source history remains separately signature-checked. Multi-user shared-owner RBAC, owner-key rotation, and remote device revocation are not implemented. [Evolu relay access boundary](https://www.evolu.dev/docs/relay#access-control), [owner credentials](https://www.evolu.dev/docs/owners)

## What goes into the replica

The projection copies non-streaming messages, text and tool-output parts, usage, selected message metadata, attachment names/types/sizes, and issue references. Explicit allowlists remove SDK session records, executable project paths, approval state, arbitrary future SDK fields, and credential configuration. A thread's `cwd` becomes empty. A project's `path` becomes empty and `missing` becomes true. These are logical project references; another device cannot execute them without the original backend/worker and its local project configuration.

For MCP configuration, only a root HTTP(S) URL is copied, such as `https://mcp.example.com/`. Any path, userinfo, query, fragment, backslash, or unsuitable scheme requires local execution-server configuration. Skill entries contain only name, sanitized HTTP(S) source URL, and revision. Skill instructions, files, executable lists, provider credentials, and local paths are excluded. This catalog is metadata, not an offline plugin installer.

These allowlists are structural filtering, not content redaction. Conversation text, errors, tool details/output, issue references, filenames, and skill source paths can contain sensitive material that users or tools put there. Do not promise that arbitrary transcript contents are free of secrets or path strings. Treat the replica and its recovery identity as sensitive conversation data. Resource URLs must themselves be suitable for disclosure; no general scanner detects credentials embedded in an otherwise permitted hostname or source path.

Personal overlays sync title, organizing state, and visit metadata for threads, plus name/pin/archive state for projects. The synced preferences are `theme`, `palette`, `sendKey`, `defaultProvider`, `defaultModel`, and `defaultEffort`. Backend `defaultMode` and `systemPrompt` remain separate. Existing server values remain available after rollback; personal changes are not written back to source SQL.

Evolu resolves concurrent writes per column using its logical timestamps. Two offline edits to the same title eventually choose one value; there is no text merge UI. Thread organization is stored as one JSON value, and project organization as another, so conflicting pin/settle/snooze or project pin/archive changes can replace that entire value. Separate metadata columns can converge independently. Unseen offline edits may arrive later; a connected relay socket does not mean all devices have finished syncing. [Evolu sync](https://www.evolu.dev/docs/sync)

## Pairing and local protection

Use Nastavení > Synchronizace on each device:

1. Sign in to the same ai-hub installation and account, and select the same workspace. First use requires an online export to establish the binding.
2. Set the private relay URL, or accept the backend-provided default. Leave it empty to retain a local-only replica. The UI shows local persistence, owner identity, relay connection, and verified revision/thread count.
3. On the original device choose Zobrazit obnovovací zálohu. Privately copy its JSON to the other device's restore form. It contains the version, binding with public key, owner mnemonic, and relay URL.
4. Choose Obnovit nebo spárovat. The target adds/opens that owner and downloads its encrypted history through the relay. The original local owner is retained and can be reopened in the identity selector; its unsynced data is not merged automatically.
5. Confirm matching OwnerIds and actual metadata/history convergence. Hide the recovery JSON and remove temporary copies from the clipboard or transfer channel.

The recovery JSON is a bearer secret for the owner's entire synced data. Keep it offline in a private backup. Do not paste it into a thread, application logs, issue, email, or recorded browser trace. Cross-device use requires the same server installation/signing identity, account, and workspace. It does not copy backend login credentials, grant workspace membership, or transfer an active provider session.

Current local authentication uses Evolu `InstantStart`. The device database uses a fixed public encryption key for account secrets, so an attacker with access to the browser profile can recover the owner identity and data. Network encryption and encrypted SQLite do not provide meaningful protection against profile access in this mode. Browser/OS profile access is the present at-rest boundary. Passkey/DeviceSecret authentication and Electron hardware/platform secret storage are not implemented. This must be an explicit deployment decision for sensitive accounts. [Upstream local authentication](https://www.evolu.dev/docs/local-auth), [privacy](https://www.evolu.dev/docs/privacy)

Check the persistence status. `NotPersisted` means only memory is available; closing the instance loses unsynced changes. Browser eviction, private browsing, storage restrictions, and origin changes can also remove local state. Keep stable application origins and test supported browsers' worker/WASM/OPFS behavior in the shipped build. Signing and sync code do not establish persistence by themselves.

## Offline behavior and web shell

An already open application can read verified history and edit local personal metadata during a network outage. Draft text stays on that device. Runtime activity, approvals, harness availability, and worker status must come from the live backend; an offline cached view is never a runtime authority.

The cached workspace boot descriptor stores only account/workspace display information needed to open a pinned replica. It omits invitation lists, real member lists, workers, pipelines, runs, and resource configuration. Its synthetic member entry grants no permission. Live API authorization is required when the connection returns. [Shell descriptor](../src/web/local-first/shell.ts)

The production service worker precaches only the public application shell and static assets, including Evolu workers and SQLite WASM. It excludes `/api/`, auth/session responses, SSE, attachment bodies, and backend errors. It never queues or replays commands. Reloading offline boots the previously verified scope from Evolu. A service worker cache is not the conversation database. Development mode does not install this production worker.

Cached worker responses are rewrapped to retain their requested URL and Turbopack bootstrap parameters. Serving a cached response's original bare URL can otherwise break opening another Evolu identity. Both offline reload and pairing after worker installation are covered by production browser tests.

A fresh profile still requires its first online visit and account authentication. If the browser refuses persistent storage, the UI explicitly reports that unsynced changes will disappear when the window closes. InstantStart does not protect against local profile access.

Delivery requests carry a device-local, account/workspace/thread-scoped retry ID. The backend persists the accepted key with the user message under its existing per-thread command lock before launching a turn. Retrying an uncertain delivery uses that key and cannot append another prompt or launch another turn. Reusing the key with a different message fails with 409. An accepted streaming reservation without an attached runtime also fails with 409 until the original execution is recovered; it never creates another turn to hide an uncertain write. External tool side effects are not an exactly-once transaction. This is a delivery retry mechanism, not an offline job queue, and the delivery key is omitted from the signed history.

## Relay configuration

Deploy [the pinned private relay](../deploy/evolu-relay/README.md). Set backend `AI_HUB_EVOLU_RELAY_URL` to a sanitized `wss://` URL. It supplies the browser default; a saved browser-local override for the scope wins, including an explicit empty URL. Relay choice is local configuration, not a synced preference. Current application construction explicitly uses `transports: []`, so Evolu's public testing relay is never an implicit fallback.

Only literal loopback addresses may use `ws://` for development. Relay URLs accept no credentials, query, or fragment. Browser TLS pages need `wss://`. Put the relay behind a VPN or an explicitly integrated authenticator. TLS and knowledge of an OwnerId do not authenticate a person. Reverse proxies must support WebSocket upgrades and idle connections longer than 60 seconds; the supplied example uses 180 seconds.

A relay sees connections and traffic metadata and stores encrypted history; it cannot read the conversation contents without the owner's encryption credentials. It can drop, delay, or withhold data. The backend signature protects source history authenticity against a writable replica or relay; local pins and high-water protect only within their stated trust limits. The relay is not an immutable audit log or a disaster recovery substitute for source SQL.

## Rollout, migration, and rollback

Before enabling local history for production accounts, back up source SQL and the projection signing record, decide whether InstantStart's profile-access boundary is acceptable, deploy a private relay, and verify device pairing/restore in a production build. Use the [relay fixture procedure](../deploy/evolu-relay/README.md#local-relay-fixture-and-two-browser-exercise) for two independent browser stores. Check reconnect, simultaneous offline conflicts, partial sync, storage refusal, restart, server identity mismatch, and account/workspace mismatch.

Replay is incremental in local storage, but the HTTP request is currently a full snapshot export. Each changed thread becomes another immutable full-thread JSON object split into chunks. Unchanged threads reuse hashes. Old manifests, old thread objects, and Evolu's CRDT history accumulate; there is no archive blob store, chunk compaction, retention limit, paginated export, or attachment prefetch. Large histories can cause expensive exports, browser writes, relay usage, and slow recovery. Measure real dataset size and sync time before broad rollout.

If imports stop midway, keep source SQL and device storage, restart the application, and request server history again. Identical exports reuse deterministic records. Other devices may still be receiving chunks and should keep their previous complete view. Do not delete the source to force completion, or equate the first incoming row with a finished migration. Opening the same owner in multiple devices/tabs requires convergence checks, not a distributed transaction assumption.

For UI rollback, choose Používat pouze serverovou historii in Synchronizace. The browser writes `ai-hub.local-first.disabled=true` and reloads. That disables the replica for this browser origin, across its scopes; it does not delete SQLite or relay history. Online behavior then reads the preserved backend source and sends personal edits through the original backend paths. The UI can re-enable local history later.

Personal Evolu overlays are not part of the backend source. Server-only mode therefore shows the backend's titles/organization/preferences rather than every personal edit. Edits made on the backend during rollback do not automatically reconcile or remove old personal overlays after re-enabling. Use Exportovat osobní metadata before rollback, then Obnovit osobní metadata for the matching scope after re-enabling or recovering an identity. This local JSON round-trip contains personal titles, organization and the six preference keys; it excludes transcript data, paths, credentials, recovery secrets and drafts. It never writes metadata back into backend execution state. The separate recovery JSON exports identity only. Retain browser/relay backups for local drafts and unsynced data.

Vymazat lokální kopii removes the selected device owner and its unsynced data after UI confirmation. It is not the rollback switch and does not erase source SQL, other devices, old relay history, or backups. Other locally retained owners are separate. Do not promise secure erasure or global deletion through this button.

## Backup and restore

Back up these layers independently and keep a coordinated recovery point:

| Layer | Preserve | Recovery limit |
| --- | --- | --- |
| Authoritative source | Consistent MySQL dump or local backend SQLite backup, all relevant server/worker namespaces, attachments, installation configuration and backend account/workspace identity | Evolu cannot reconstruct runtime authority, files, or credentials from the projection. |
| Signing identity and revisions | Entire installation-scoped `local-first.json` SQL document with private PKCS8 key, installation ID, counters, and scope fingerprints | Regenerating the key breaks existing SPKI pins. An old record can rewind export revisions. |
| Relay | Consistent stopped-volume archive or supported SQLite backup covering the entire relay data directory | Contains only changes that reached that relay. Does not include owner recovery credentials. |
| Owner identity | Private recovery JSON for every account/workspace owner actually used | Contains no transcript dataset, local revision high-water, `_draft` rows, or unsynced metadata. |
| Device/browser state | Closed-profile or platform-supported consistent backup of browser data, including Evolu SQLite/OPFS, localStorage bindings/high-water/relay choices, and local-only drafts | An identity or relay backup alone cannot restore changes that never left a lost device. |

`local-first.json` names the logical Disk document. The backend's Disk abstraction migrates it into the SQL document store, so a loose filesystem file may not exist. Do not back up only a filename from the data directory. In MySQL the record belongs to the correct database namespace and installation scope alongside the rest of the source documents. Use a consistent database backup and protect the private signing key as carefully as backend credentials.

Stop writes or use the database's consistent backup tooling. Verify a restore in an isolated installation, preserving the original installation/account/workspace IDs and signing record. Compare the restored revision state with the devices' observed high-water before reopening production clients. Do not log or print signing private keys to compare them; compare public keys and reviewed revision metadata.

Restore the relay volume while stopped, then authenticate devices to the restored ai-hub installation and use the UI recovery JSON for the matching scope. Devices with newer retained Evolu history may refill an older relay; verify actual convergence and source history before assuming this happened. Restore the original browser data if local-only drafts or unsynced changes are needed. Keep the old source and device backups until those checks pass.

## Verification status

This guide defines expected boundaries and operational procedures. Source/registry inspection verifies API and image settings, not application runtime behavior. A relay health probe verifies database readability, not pairing, offline reload, signature rejection, conflict convergence, or permission enforcement. Record the actual commands and results from implementation validation separately. Actual verification results are recorded below.

## Validation

The production browser tests use the real Next standalone output, SQLite workers and pinned Docker relay. `test/e2e/local-first.spec.ts` verifies two independent browser stores, private owner recovery, offline edits, conflict convergence, pin/settle/snooze, personal preferences, workspace pairing rejection, device-local drafts, offline reload and reconnect. Unit and HTTP tests verify signature/hash rejection, partial objects, source migration/restart durability, account/workspace isolation, rejected agent/status ingestion and idempotent execution delivery. Existing suites retain SSE, approvals, brokers, pipelines, local/remote workers, SQLite and MySQL regression coverage.

Run `npm run check`, then `AI_HUB_TEST_EVOLU_RELAY_URL=ws://127.0.0.1:4000/ npm run test:e2e`. Set `AI_HUB_TEST_MYSQL_URL` to an isolated test database to include MySQL migrations and HTTP runtime regressions. CI supplies MySQL and the real relay. See the PR for the completed run and any environment-specific exclusions.
