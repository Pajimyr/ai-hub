# Workflow refactor orchestration

Goal: trusted Git plugins composed into workspace JSON workflows, executed only on selected workers, with durable triggers and settings UI.

Canonical selection: `sh .codex/plans/graph.sh` supplies explicit plans root, glob and all dependency edges. See graph.json for graph_id, selection_hash, snapshot_path and state_dir. No excluded wrapper plans.

```mermaid
flowchart LR
  F[Foundation: root + targeted research] --> P[Plugin runtime: plugin_runtime]
  F --> D[Evolu: evolu_data]
  F --> T[Dispatch and triggers: root]
  F --> U[UI: workflow_ui then Sonnet 5.5]
  P --> V[Integration: root; independent security_review; packaging_docs]
  D --> V
  T --> V
  U --> V
  V --> C[Local checks, browser, standalone, desktop; commit and push]
```

Limits: config max_threads=6, max_depth=1; runtime supports four concurrent agents including root. Use root plus three leaves. No nesting.

Wave 1 foundation evidence: root owns shared contracts and reads transport; plugin agent researches exact installed Mastra API and owns plugin SDK/loader/compiler after root freezes interfaces; data agent researches Evolu and owns persistence changes after interface freeze; UI agent reads settings and owns new workflow settings component after interface freeze. All start with read-only evidence until root handoff.
Wave 2: root owns transport and trigger service; other owners implement disjoint modules. Wave 3: independent security review and integration/E2E review by fresh agents, then root fixes, required tests, docs, commits and push.
Critical path: verified contracts -> worker transport + plugin runtime -> trigger integration -> verification.

Write ownership: root src/shared/workflows.ts, workspaces.ts, workspaces/protocol.ts, worker.ts, remote-workers.ts, workflow service/routes, application integration and package files. Plugin lane src/server/workflows/{plugins,compiler,executor}.ts, src/shared/plugin-sdk.ts, examples/workflow-plugin and test/workflow-plugin*. Data lane shared Evolu schema/storage projection and data tests. UI lane new web/workspace/Workflows.tsx and WorkspaceSettings integration, UI tests. Shared contract changes go through root. No two writers own one file. Stop and report before scope expansion; never revert other edits.

Evidence merge after research, interface freeze before writes, focused tests at each merge, final real check/e2e/standalone plus desktop build. Tradeoffs and limits belong in docs/workflows.md.
