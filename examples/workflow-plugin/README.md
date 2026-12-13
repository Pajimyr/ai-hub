# Greeting plugin

This directory is a complete Git plugin for AI Hub's worker runtime. It exports a native Mastra tool, a custom step, a nested workflow and a webhook input adapter. The example uses `@mastra/core` 1.89.0 and Zod 4, supplied by the worker. The worker's persistence adapter is `@mastra/libsql` 1.34.0.

Create a repository from this directory, commit it, and publish its HTTPS Git URL. In workspace settings, explicitly trust and install that URL. Installation reads `ai-hub-plugin.json` and pins the resolved Git commit. Updating resolves another commit; runs already queued retain their original definitions and plugin commits.

Start a dedicated AI Hub worker with `AI_HUB_PLUGIN_SOURCES` set to a JSON list containing that exact URL. For example:

```sh
# Register and assign the worker first. Copy its connection-specific public key
# from Workspace settings → Workflows → Worker a pluginy. Never reuse another device key.
export AI_HUB_WORKFLOW_PUBLIC_KEY="<dispatch-server-public-key>"
export AI_HUB_PLUGIN_SOURCES='["https://github.com/your-account/greeting-plugin.git"]'
npm run worker
```

Worker connection, token and workspace assignment still use the existing AI Hub worker setup. Select that worker as the workspace's main worker, create a workflow with the JSON in `workflow.json`, and run its manual trigger with `{"name":"Ada"}`. The result is `{"text":"HELLO ADA!"}`. Configure the webhook listener secret in the hub settings using the `GREETING_WEBHOOK` reference from the example. Send `{"name":"Ada"}` to the webhook URL shown by the UI, with `Authorization: Bearer <listener-secret>` and a unique `X-Event-Id`. The worker secret environment is separate and is used only by executable plugin code. The disabled daily trigger can be enabled for 09:00 Europe/Prague.

For a local development repository, the hub operator must set `AI_HUB_ALLOW_LOCAL_PLUGINS=1`, and the worker's source allowlist must contain the exact absolute repository path. The unit test creates and commits such a repository without network access.

## Contract

`ai-hub-plugin.json` declares API version 1, an ID, a name, a relative `.mjs` entry and the exact names of all exported tools, steps, workflows and webhook handlers. Empty categories use empty arrays. The runtime rejects undeclared, missing and duplicate export names. Entry and manifest symlinks, parent traversal and credential-bearing Git URLs are rejected.

The entry must export `createPlugin(context)`. It returns an object whose `tools`, `steps`, `workflows` and `webhooks` records match the manifest. Each factory invocation returns fresh native Mastra objects. The worker resolves configuration references before constructing the selected node; discovery does not call the factory with an empty configuration. Webhook factories receive the worker configuration map directly. See [the SDK types](../../src/shared/plugin-sdk.ts) and [the implementation](index.mjs). No wrapper API replaces native Mastra schemas or execution.

The worker calls the factory with a workspace ID, a run ID, a cooperative cancellation signal, resolved configuration aliases, and a `secret(reference)` helper. `secret("SERVICE_KEY")` reads `AI_HUB_PLUGIN_SECRET_SERVICE_KEY` on the worker. It returns `undefined` if the reference is unavailable. A workflow node can set `configRefs: {"region":"SERVICE_REGION"}`; the factory then receives `context.config.region` from the worker operator's `AI_HUB_PLUGIN_CONFIG` JSON map. Configuration references are persisted; the worker's values and secrets are not stored in Evolu. Avoid returning secrets in outputs or errors because those are visible in run history.

A JSON webhook handler accepts `{headers, body, rawBody}` and the context, then returns workflow input. Authentication and event deduplication happen before dispatch on the hub; the executable adapter runs on the selected worker. Inspect `context.signal` during long operations. Native Mastra tools and steps should honor their own `abortSignal`.

## JSON composition

Each ordered node selects a plugin export and maps JSON input with `{{input.path}}` or `{{outputs.previousNode.path}}`. A whole placeholder preserves JSON types. Embedded placeholders produce strings. References may only read workflow input and earlier node outputs. Missing paths fail visibly; mapping never evaluates JavaScript. The adapter uses Mastra's native `.map()`, `.then()`, `createStep()`, `cloneStep()` and nested workflows. Mastra validates each native export's input/output schemas.

The MVP composer is sequential. A plugin can export a native workflow with branches, parallel steps or other Mastra control flow when needed. Mastra's dynamic JSON API cannot rehydrate custom executable step closures, so AI Hub uses this small compiler while keeping orchestration in Mastra.

## Runtime and trust

Publish ready-to-load ESM files. The loader does not run npm, build commands, lifecycle scripts or Git hooks. Plugins import the worker's exact installed dependencies through a host dependency link. Bundle any additional application code into the repository's ESM output; do not rely on an npm installation inside the checkout.

Plugins are trusted executable code with the worker process's filesystem, network and environment access. An operator allowlist and an explicitly pinned dispatch-server public key are required independently of workspace manager installation permission. Configured workers verify every command envelope before mutation; shared transport credentials cannot sign new workflow or agent requests. Workflow outputs are returned only to an authenticated signed command, not the bearer-only state probe. A separate worker process is not a security sandbox. Run workers under a dedicated OS account/container with access appropriate for every plugin it trusts.

The worker durably records receipt before importing plugins or starting execution. It retains deduplication records and native Mastra snapshots. A crash marks uncertain runs interrupted and does not automatically retry their effects. Explicit re-runs can duplicate external side effects. Cancellation is cooperative and cannot undo completed effects. Native suspended runs retain snapshots, but this MVP does not expose a resume action in the UI.
