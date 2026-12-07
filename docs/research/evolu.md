# Evolu for ai-hub local-first storage

Verified 2026-12-07 against official Evolu documentation, the `evoluhq/evolu` source at commit [`4eedb2272841bdeb2d7c3387784ba157d2f33f1c`](https://github.com/evoluhq/evolu/commit/4eedb2272841bdeb2d7c3387784ba157d2f33f1c), and read-only npm registry queries. This is implementation research. No Evolu installation, runtime integration, Docker deployment, or browser verification was performed.

## Decision-relevant findings

Evolu fits browser-local SQLite data that must work offline and sync encrypted changes between devices. Its account is a cryptographic owner. Restoring that owner's mnemonic restores control over its data. A relay stores encrypted history and cannot evaluate application permissions inside it. Workspace authorization, privileged agent operations, and remote execution still need their own trusted enforcement.

For ai-hub, a shared owner is an access credential for the owner's data. A membership row with `role = viewer` cannot restrict a collaborator who already has the owner's write credentials. Access cannot currently be revoked without moving data to another owner and sharing that owner with the remaining collaborators. This is an architectural constraint, not a missing UI check. [Owner source][owner] [Relay access control][relay-doc] [Local auth][auth-doc]

Current documentation and search results contain different generations of API examples. Target the versions below. In particular, use `transports`, `createEvoluApp`, `createEvoluBinding`, and `app.add`. Do not copy Evolu 7 examples using `restoreAppOwner`, `resetAppOwner`, or `createEvolu(deps)(Schema, config)`. The current `EvoluConfig` has no `syncUrl` property. [Current construction/config source][evolu] [Upgrade guide][upgrade]

## Versions and local compatibility

These are npm `latest` values observed during this research. The packages have independent version numbers.

| Package | Version | Relevant dependency constraint |
| --- | --- | --- |
| `@evolu/common` | `8.30.0` | Node `>=24.20.0`; Kysely `0.29.7` |
| `@evolu/react` | `11.4.0` | Peers `@evolu/common ^8.30.0`, React `>=19` |
| `@evolu/react-web` | `3.2.1` | Peers common `^8.24.0`, web `^3.6.3`, React/React DOM `>=19` |
| `@evolu/web` | `3.9.1` | Node `>=24.20.0`; SQLite WASM `3.54.1-build4` |
| `@evolu/relay` | `4.3.7` | Node `>=24.20.0`; common `8.30.0`, nodejs `4.6.1` |

Verification commands were `npm view <package> version dist-tags engines dependencies peerDependencies exports --json` as applicable. Registry metadata can be rechecked through the [common registry endpoint](https://registry.npmjs.org/@evolu/common/latest), [React endpoint](https://registry.npmjs.org/@evolu/react/latest), [React web endpoint](https://registry.npmjs.org/@evolu/react-web/latest), [web endpoint](https://registry.npmjs.org/@evolu/web/latest), and [relay endpoint](https://registry.npmjs.org/@evolu/relay/latest).

At the initial inspection, ai-hub declared Next `^16.5.0`, React `^19.3.1`, TypeScript `^7.0.2`, and Node `>=22.13`. `npm ls @evolu/common @evolu/react @evolu/web --depth=0` returned an empty tree. The shell's Node was `v22.22.3`. Current Evolu therefore needs a Node runtime change before its supported install/build path can be validated. No package manifests or lockfiles were modified by this research.

The official guide requires TypeScript 7+, `strict`, and `exactOptionalPropertyTypes`; include `esnext` or `ESNext.Disposable` in compiler libraries for disposal types. The Next example also uses `moduleResolution: "bundler"`. React 19 is the current binding's peer requirement. [Getting started][start] [Next example TypeScript config][next-ts]

Read root `AGENTS.md` and `dist/web/AGENTS.md`. The requested local Next guide directory, `node_modules/next/dist/docs/`, was absent during inspection. No application code was written. Resolve that documentation requirement before implementation; this note does not establish compatibility of this project's particular Next build or Electron packaging.

## Browser SQLite and Next.js setup

The React web integration uses four direct packages: `@evolu/common`, `@evolu/react`, `@evolu/react-web`, and `@evolu/web`. `@evolu/web` supplies the SQLite WASM dependency. Use `createEvoluDeps` from `@evolu/react-web` for React DOM's `flushSync` integration, and `createRun` from `@evolu/web`. [Getting started source][start-source] [React web deps][react-web]

The official Next example puts the database module behind a client component and `dynamic(..., { ssr: false })`. Its explanation is precise: web deps can render empty rows on the server, but the browser's private local data cannot be rendered there. SSR with server deps is possible for public/shared data only. Keep private owners, mnemonics, and their data out of Server Component props and server rendering. [Next page][next-page]

Create the `Run`, binding, and app promise once in the client module, outside React components and effects. Each `createEvolu` call creates an owned instance; it is not the old name-based singleton cache. Both apps and instances are `AsyncDisposable`; an explicit lifecycle owner can call `await instance[Symbol.asyncDispose]()` when ending them. [Construction source][evolu] [React binding][react]

An illustrative current bootstrap, deliberately with sync disabled:

```tsx
"use client";

import { AppName, createEvoluApp } from "@evolu/common";
import { createEvoluBinding } from "@evolu/react";
import { createEvoluDeps } from "@evolu/react-web";
import { createRun } from "@evolu/web";

// Schema is the plain object shown in the schema section below.
const run = createRun(createEvoluDeps());
const binding = createEvoluBinding<typeof Schema>();
const appPromise = run.orThrow(
  createEvoluApp(Schema, {
    appName: AppName.orThrow("ai-hub"),
    auth: { type: "InstantStart" },
    createFirstAppOwner: true,
    transports: [],
  }),
);
```

This illustrates API shape only. `InstantStart` uses a public device-database key and is unsuitable as protection for sensitive ai-hub accounts. Choose the auth mode before shipping. The passkey flow below creates `appPromise` only after unlocking.

Render `binding.EvoluAppProvider` with `value={appPromise}` and a required `withoutAppOwner` element under Suspense and an error boundary. Descendants call `binding.useEvolu()` and query hooks. `withoutAppOwner` can use `useEvoluApp` and `useAppOwners`, but cannot use `useEvolu`. An account switch remounts the account's descendants. Render the `run.deps.evoluError` store outside the boundaries that may remain suspended. [React binding][react]

### Workers, WASM, persistence

- `@evolu/web` creates module workers with `new URL("Db.worker.js", import.meta.url)` and `new URL("Shared.worker.js", import.meta.url)`. Both files were confirmed in the published `@evolu/web@3.9.1` tarball, read in memory without installation or extraction to the repository. [Web deps source][web]
- `@evolu/sqlite-wasm` exports `sqliteWasmUrl`, a bundler-recognized `new URL("../wasm/sqlite3.wasm", import.meta.url)`. The published binary is `dist/wasm/sqlite3.wasm`. Next must emit and serve it and the workers in the final build. `application/wasm` enables streaming compilation; the loader can fall back to bytes. [WASM URL source][wasm-url] [Web SQLite loader][web-sqlite]
- The official Next config transpiles `@evolu/common`, `@evolu/react`, `@evolu/react-web`, `@evolu/sqlite-wasm`, and `@evolu/web`. Its Turbopack aliases point to `../../packages/web/src/...worker.ts` because that example lives in Evolu's monorepo. Those relative source paths do not exist in ai-hub. Treat them as monorepo setup, not an npm consumer recipe. Validate worker resolution against the published package. [Next config][next-config]
- SQLite uses OPFS sync access handles through `opfs-sahpool`, inside workers. This VFS requires neither `SharedArrayBuffer` nor cross-origin isolation, so COOP/COEP headers are not an Evolu requirement for this path. Evolu serializes access with a leader Web Lock because one pool can open a directory at a time. [SQLite WASM README][wasm]
- When browser storage is unavailable, Evolu can run in memory. Read `await evolu.devicePersistence` and handle `NotPersisted`; unsynced data disappears when that instance ends. SharedWorker fallback can support only one tab. Updates in another tab, Safari worker replacement, and returning from the back-forward cache can cause reloads. [Web deps source][web]
- `appName` is required, URL-safe, and 1 to 41 characters. Keep it stable. Stored database identity also depends on the AppOwner. Another app name opens another local database but does not isolate sync when owners and relays are the same. Case-only name changes can collide on case-insensitive storage. [Config source][evolu]

Implementation checks still needed include production worker/WASM URLs, the packaged standalone Next output, Electron origin and storage persistence, storage refusal, and multiple tabs. The research verified shipped APIs and assets, not those runtime behaviors in ai-hub.

## Accounts, mnemonics, and local protection

`createEvoluApp(Schema, config)` returns a `Task<EvoluApp<...>, UnknownError, ...>`; execute it through the long-lived `Run`. It manages account secrets in a local device database. `app.current.get()` is null or the open account, whose `evolu` is a promise. `evolu.appOwner` is synchronous and contains `mnemonic`. `createFirstAppOwner: true` creates exactly one first account when the device database is created, including across simultaneous tabs. It does not recreate an account every time the list becomes empty. [App source][evolu] [Local auth][auth-doc]

The current restore path is:

```ts
import { MnemonicFromString, mnemonicToOwnerSecret } from "@evolu/common";

const parsed = MnemonicFromString.fromUnknown(input);
if (!parsed.ok) {
  // Show a validation error. Do not log the input.
} else {
  const result = await app.add(mnemonicToOwnerSecret(parsed.value));
  if (!result.ok) {
    // Handle the returned error without logging secret material.
  }
}
```

`MnemonicFromString` normalizes NFKD, lowercase, and whitespace before validating an English BIP-39 mnemonic. `Mnemonic` alone accepts only its canonical lowercase spelling with single spaces. Their mnemonic validation errors omit the supplied secret. `app.add(secret, optionalName)` persists the account and opens it, returning `Promise<Result<OwnerId, UnknownError | EvoluDisposedError>>`. Adding an already stored secret updates its entry rather than creating another identity. [Type source][types] [App source][evolu]

Restoring requires the same owner secret and reachable relays holding its history. `_`-prefixed local-only tables cannot come back from relays. A mnemonic cannot reconstruct changes that existed only on a lost device. Losing only the passkey/device secret while the account's encrypted local database remains is different: restoring the mnemonic on that device can reopen its unsynced data. [Local auth source][auth-source]

Other exact account APIs:

| API | Effect |
| --- | --- |
| `createOwnerSecret(run.deps)` | Generates a random 32-byte owner secret, represented by 24 mnemonic words. |
| `app.add(secret, name?)` | Adds/restores an account and opens it. |
| `app.open(ownerId)` | Opens a listed account in this tab; other tabs retain theirs. Returns void. |
| `app.appOwners` | Reactive store of locally known account entries. |
| `app.rename(ownerId, nameOrNull)` | Sets or removes a local display name. |
| `app.remove(ownerId)` | Deletes this device's account copy, including unsynced changes; remote data stays. Returns a Result promise. |

If the application manages secrets itself, use `createAppOwner(ownerSecret)` and `await run.ok(createEvolu(Schema, { appName, appOwner, transports }))`. `createEvolu` does not generate or persist an owner secret for the application. Persisting a newly generated owner in plain localStorage would undo the security of encrypted SQLite. [Owner source][owner] [Bring your own accounts][auth-doc]

### Auth mode is a release decision

`InstantStart` encrypts the device database with a fixed, public key. An attacker who can read the stored files can recover the account secrets. `DeviceSecret` protects those secrets using a key the application obtains separately. Switching an existing compromised account to stronger local storage cannot revoke copied secrets, so Evolu treats the mode as fixed. [Privacy][privacy-doc] [Local auth][auth-doc]

On the web, the official helper is `createPasskeyAuth({ appName, rpName, userName })` from `@evolu/web`, run with `run.orThrow`. It returns an async-disposable object with `state`, `unlock(): Promise<void>`, and `startOver({ confirm })`. Subscribe to its state:

- `Locked`: invoke `auth.unlock()` from a user click.
- `Unlocking` or `StartingOver`: show progress.
- `Unlocked`: pass `{ type: "DeviceSecret", secret: state.secret }` to `createEvoluApp`. Keep the created app promise outside component state.
- `Failed`: offer retry, including when a provider lacks WebAuthn PRF support. A first setup can fail on its second prompt and succeed on retry. Only offer destructive start-over when `canStartOver` allows it.
- `NotPersisted`: the official guide uses an in-memory InstantStart session instead of repeatedly creating passkeys. Display the loss-of-storage state.

A passkey is required on each start in each tab, and passkeys do not replace mnemonic backups. For this flow the official guide sets `createFirstAppOwner: false` so onboarding can offer creation or restore after unlocking. [Passkey implementation][passkey] [Local auth][auth-doc]

Evolu does not yet integrate Electron `safeStorage` itself. Its official guidance says an Electron application with sensitive data must create and keep its own `DeviceSecret`, using a suitable platform mechanism. Browser passkey availability in ai-hub's Electron environment was not verified. [Local auth source][auth-source]

## Schema, queries, and mutations

Schemas are plain objects of Standard Schema-compatible column validators. Every table needs an `id` whose output extends Evolu `Id`. Other outputs must fit `SqliteValue`. This is the current API, replacing older `table`/`database` schema-helper examples. [Schema guide][schema-doc] [Schema source][schema]

```ts
import {
  createQueryBuilder,
  id,
  type KyselyNotNull,
  NonEmptyTrimmedString100,
  nullOr,
  SqliteBoolean,
  sqliteTrue,
} from "@evolu/common";

const NoteId = id("Note");
const Schema = {
  note: {
    id: NoteId,
    title: NonEmptyTrimmedString100,
    isPinned: nullOr(SqliteBoolean),
  },
};

const createQuery = createQueryBuilder(Schema);
const notesQuery = createQuery((db) =>
  db.selectFrom("note")
    .select(["id", "title", "isPinned"])
    .where("isDeleted", "is not", sqliteTrue)
    .where("title", "is not", null)
    .$narrowType<{ title: KyselyNotNull }>()
    .orderBy("createdAt"),
);
```

Evolu adds `createdAt`, `updatedAt`, `isDeleted`, and `ownerId`. SQLite booleans are `0`/`1`; use `sqliteTrue`, `sqliteFalse`, or `booleanToSqliteBoolean`. Every user column except `id` is nullable in query results even if inserts require it. Sync can deliver an update before insertion, and old app versions lack newer columns. Filter for the values a view needs and then narrow Kysely's type, as above. Relations are SQL joins or `evoluJsonArrayFrom`/`evoluJsonObjectFrom` subqueries. [Schema guide][schema-doc] [Queries source][queries]

`binding.useQuery(notesQuery)` returns reactive rows and uses Suspense. `useQueries` starts several loads together; keep the number/order of queries stable. Outside React, `await evolu.loadQuery(notesQuery)` returns rows; `subscribeQuery(query)(listener)` provides a subscription. These are local reads, not HTTP backend reads. [React binding][react] [Evolu interface][evolu]

Mutation shapes are:

```ts
const { id: noteId } = evolu.insert("note", {
  title: NonEmptyTrimmedString100.orThrow("A note"),
});
evolu.update("note", { id: noteId, isPinned: sqliteTrue });
evolu.update("note", { id: noteId, isDeleted: sqliteTrue });
// upsert takes id plus every non-nullable application column.
evolu.upsert("note", {
  id: noteId,
  title: NonEmptyTrimmedString100.orThrow("A note"),
});
```

`insert` generates the ID; `update` requires only the ID; `upsert` requires ID and all required columns. Each mutation returns `{ id }` synchronously, before durable storage. Destructure that object before using its ID in another mutation. The optional third argument accepts `onSuccess`, `onError`, and `owner`. Validate untrusted data before calling a mutation: current mutations accept validated outputs and do not rerun column validators. [Mutation source][schema] [Evolu interface][evolu]

`onSuccess` means the local batch committed and subscribed queries refreshed. It does not mean every relay received the mutation or an external action completed. Same-microtask mutations share a local SQLite transaction, but remote devices can receive those mutations separately. Only the columns of one mutation arrive together. A drift-quarantined mutation can be stored successfully without appearing in application rows. [Mutation source][schema] [Timestamp source][timestamp]

Synced mutations must fit `maxMutationSize`, currently `640_000` encoded bytes. Oversized mutations throw before saving. `getMutationSize(table, values)` measures them. Bound text and binary columns; a single mutation is not a storage API for arbitrary images, attachments, or unbounded transcripts. Local-only tables are exempt. [Size limit source][evolu]

Released schemas evolve by addition. Do not rename/remove tables or columns or change their types. Unknown changes wait in quarantine and can be applied after a compatible schema is opened. User-defined unique indexes are rejected because concurrent offline devices cannot enforce global uniqueness. Deterministic IDs via `createIdFromString` can support deliberate idempotent imports, but upserts still rewrite the columns supplied. [Schema guide][schema-doc]

## CRDT and application behavior

Evolu keeps append-only changes and resolves each row column by the latest timestamp. Its timestamp combines physical milliseconds, a counter, and a random database-session ID. Devices that receive the same changes converge regardless of arrival order. Receiving a change advances the logical clock so later local writes sort after observed changes. This does not establish the true real-time ordering of independent offline edits. A five-minute clock-drift policy quarantines far-future changes. [Sync source][sync] [Timestamp source][timestamp]

Concurrent edits to different columns can both survive; concurrent replacements of the same text column select one winning value. Application implication: storing a whole workspace, document, or ordered list as one JSON/text value gives that value a single conflict boundary. Evolu's generic column merge is not a character-level collaborative editor. Model independently editable items as separate rows/columns where that matches the domain. [Column merge specification][sync]

History can arrive in any order, with incomplete rows and missing relations until other changes arrive. A local transaction is not a distributed transaction. No query can prove that all older offline changes have already arrived. Decisions requiring a global uniqueness guarantee, a final membership list, a globally bounded balance, or exactly-once external execution need coordination elsewhere. For ai-hub, executing agent commands or spending provider quota should not be triggered solely by a replicated row becoming visible. This is an application design inference from Evolu's documented coordination limits. [Sync source][sync] [Queries source][queries]

New devices fetch an owner's full history. Use separate shard/shared owners when data needs an independent sync boundary. By default only the AppOwner syncs. Creating a shard/shared owner does not automatically make every database sync it. [Owner source][owner] [Sync source][sync]

## Relay configuration and self-hosting

The current configuration is an array, not `syncUrl`:

```ts
import { WebSocketUrl } from "@evolu/common";

const transports = [
  { type: "WebSocket" as const, url: WebSocketUrl.orThrow("wss://relay.example.com/") },
];
// Pass transports to createEvoluApp or createEvolu.
// transports: [] disables sync.
```

Omitting `transports` uses `wss://free.evoluhq.com/`, whose data may be deleted. A self-hosted relay must therefore be set explicitly for production. An owner may sync through several relays; clients carry changes between them. The protocol does not require relay-to-relay replication. Direct P2P transports are not implemented. [Config source][evolu] [Relay guide][relay-doc] [Sync source][sync]

`evolu.useOwner(owner, { transports })` enables an owner and returns a cleanup function. With no override it uses the configured default relays. The override must be a non-empty array. The old second-argument transport array is rejected. For example, an app created with `transports: []` can later start syncing its existing data with `evolu.useOwner(evolu.appOwner, { transports })`. `binding.useOwner(owner, options)` manages that registration while a component is mounted. [Evolu source][evolu] [React binding][react]

The official relay is available as `@evolu/relay` and `docker.io/evoluhq/relay`. The official Docker command is:

```sh
docker run -d --restart unless-stopped --log-driver local \
  -p 4000:4000 -v evolu-relay-data:/app/data docker.io/evoluhq/relay:4
```

The floating major tag is the upstream example; production can pin a verified version/digest. Tags follow npm versions. Official files provide both [plain Docker Compose][compose] and [Compose behind Caddy with automatic TLS][caddy]. HTTPS pages need `wss://`, not an insecure public `ws://` connection. The Caddy recipe exposes only ports 80/443, retains certificates and relay data in volumes, and forwards to internal port 4000. [Relay README][relay-readme]

Relevant relay settings and operations:

| Setting/endpoint | Current behavior |
| --- | --- |
| `PORT` | Defaults to `4000`; `EVOLU_RELAY_PORT` is unsupported. |
| `EVOLU_RELAY_MAX_OWNER_BYTES` | Optional per-owner quota such as `10MiB`; unset means unlimited. No total-disk limit. |
| `EVOLU_RELAY_LOG_LEVEL` | Defaults to `log`; debug includes OwnerIds, trace includes write keys and stored encrypted changes. |
| `GET /health`, `HEAD /health` | 200 while database file can be read, 503 otherwise. |
| Proxy idle timeout | Must exceed the relay's 30-second heartbeat interval. |

Unknown or invalid supplied `EVOLU_RELAY_*` values stop the relay. Soft-deleted rows still consume append-only history quota. Set connection limits at the reverse proxy. Preserve the `/app/data` volume and plan disk backups separately. For custom admission/quota behavior, the official README points to `createRelay` from `@evolu/nodejs`; this is separate from the browser client package. [Relay README][relay-readme] [Relay guide][relay-doc]

## Security boundaries and workspace authorization

The AppOwner mnemonic grants control over all that owner's data. Do not use the same AppOwner mnemonic as a workspace invitation. Use distinct `SharedOwner` credentials when sharing selected data, and retain a separate identity for each person's private data. This recommendation follows the owner boundaries described in the official source. [Owners][owner]

Exact sharing APIs are `createSharedOwner(createOwnerSecret(run.deps))` and `createSharedReadonlyOwner(sharedOwner)`. The writable form contains an ID, encryption key, and write key. The read-only form carries ID and encryption key but no write key. Supply the intended writable owner as the third mutation argument, `{ owner: sharedOwner }`, and register the owner with `useOwner` on each participating device. Credentials and relay choices must be distributed and persisted by the application; constructing a shared owner does not create an invitation service. [Owner source][owner] [Mutation options][schema]

A local database can contain rows from several owners. Scope workspace queries with `ownerId` explicitly; a query without such a predicate does not gain workspace isolation from the current screen or selected membership. This is an application implication of the shared schema, system owner column, and ordinary SQL queries. [Schema source][schema] [Queries source][queries]

Important limits for ai-hub:

- A write-capable shared owner grants equivalent owner-level data access to every holder. There is no built-in workspace administrator/member/viewer policy engine, authenticated user directory, per-row membership enforcement, or author attribution authenticated by a distinct per-person signing identity. The session NodeId orders changes; it is not a user identity. These are implications of shared symmetric owner keys and the documented writer model. [Owners][owner] [Sync][sync]
- A local `role` column and hiding UI actions do not revoke capabilities already shared. The current shared-owner source says revocation requires a new owner and moving the data. A removed collaborator retains downloaded data. Write-key rotation/revocation is not implemented. [Owner source][owner] [Relay access control][relay-doc]
- Relay admission is separate from application authorization. `isOwnerAllowed` checks the OwnerId named by a connection. It does not identify a person, prove possession of a mnemonic, or restrict the admitted connection to that one owner's data. `isOwnerWithinQuota` can reject storage for particular owners. Put a private relay behind host authentication, a VPN, or another deliberate access boundary. TLS alone does not make the reference relay private. [Relay access control][relay-doc]
- Anyone who knows an OwnerId and reaches its relay can download its encrypted history and see timestamps, session NodeIds, and approximate change sizes. Relays also see IP addresses and the write key; those keys cannot decrypt or forge legitimate encrypted changes. A holder can nevertheless exhaust quota or disrupt sync. OwnerIds belong in private logs only. [Privacy source][privacy] [Relay access control][relay-doc]
- A relay accepts the first write key registered for an OwnerId. Someone who learns the ID and writes first can squat it. Recovery needs operator deletion of that relay owner's stored data and preventing renewed squatting. Do not interpret an OwnerId allowlist as proof of account ownership. [Relay access control][relay-doc]
- The relay cannot enforce permissions derived from encrypted workspace tables. Server-side provider calls, tool execution, process launch, and access to remote files need their own authenticated authorization checks. Sharing an Evolu owner does not authorize those operations. This is an ai-hub architecture inference from relay visibility and owner-level credentials. [Privacy][privacy-doc] [Local auth][auth-doc]

Evolu encrypts/authenticates changes before transmission and encrypts local stored databases. That does not protect an unlocked renderer from malicious same-origin code, compromised application code, screen capture, clipboard exposure, or deliberate exports. `exportDatabase` produces an unencrypted SQLite file. Mnemonics should appear only in an explicit recovery UI, and should never enter telemetry, URLs, server requests, or application logs. [Privacy source][privacy]

## Deletion and operational pitfalls

`update(table, { id, isDeleted: sqliteTrue })` soft-deletes synced rows. History remains on devices and relays, and queries must exclude it. `_`-prefixed table rows never sync, keep no synced history, and delete physically. [Schema source][schema] [Privacy source][privacy]

Current `deleteDatabase(): Promise<Result<void, DeleteDatabaseError>>` deletes this device's instance database. `deleteOwner(shardOrSharedOwner)` deletes that owner's local rows/history and ends its sync registrations in the database; it does not accept an AppOwner. `app.remove(id)` removes a local account. None of these deletes the owner's data from relays. A later registration/restore can download that remote data again. Some older official pages still say these methods throw as unimplemented; the pinned current source documents and implements local deletion. Remote owner deletion is still not implemented by clients. [Current deletion source][evolu] [Privacy source][privacy]

A shared/shard owner's boundary is useful for selective sync and local deletion today. Do not promise complete deletion from all devices, backups, freed storage, or relays based on it. Do not use mutable owner-scoped rows as a final audit log or assume a restored account has finished syncing when the first query returns. Surface fatal errors, owner sync status, persistence state, and recovery backup requirements in the product. [Privacy source][privacy] [Sync source][sync] [React binding][react]

## Sources

The source links below are pinned to the inspected commit; evolu.dev pages and registry `latest` endpoints can change. Examples in this note are adapted API sketches and were not compiled against installed Evolu packages.

[evolu]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/common/src/local-first/Evolu.ts
[owner]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/common/src/local-first/Owner.ts
[schema]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/common/src/local-first/Schema.ts
[types]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/common/src/Type.ts
[timestamp]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/common/src/local-first/Timestamp.ts
[react]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/react/src/local-first/createEvoluBinding.ts
[react-web]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/react-web/src/local-first/Evolu.ts
[web]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/web/src/local-first/Evolu.ts
[web-sqlite]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/web/src/Sqlite.ts
[wasm]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/sqlite-wasm/README.md
[wasm-url]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/sqlite-wasm/src/WasmUrl.ts
[next-page]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/examples/react-nextjs/app/page.tsx
[next-config]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/examples/react-nextjs/next.config.ts
[next-ts]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/examples/react-nextjs/tsconfig.json
[start]: https://www.evolu.dev/docs/local-first
[start-source]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/web/src/app/(docs)/docs/local-first/page.mdx
[schema-doc]: https://www.evolu.dev/docs/schema
[upgrade]: https://www.evolu.dev/docs/upgrading
[auth-doc]: https://www.evolu.dev/docs/local-auth
[auth-source]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/web/src/app/(docs)/docs/local-auth/page.mdx
[passkey]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/packages/web/src/local-first/Passkey.ts
[queries]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/web/src/app/(docs)/docs/queries/page.mdx
[sync]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/web/src/app/(docs)/docs/sync/page.mdx
[privacy-doc]: https://www.evolu.dev/docs/privacy
[privacy]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/web/src/app/(docs)/docs/privacy/page.mdx
[relay-doc]: https://www.evolu.dev/docs/relay#access-control
[relay-readme]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/README.md
[compose]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/docker-compose.yml
[caddy]: https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/docker-compose.caddy.yml
