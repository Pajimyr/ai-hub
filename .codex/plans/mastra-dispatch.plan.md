---
name: mastra-dispatch
overview: Dispatch durable workflow jobs exclusively to the selected worker
todos:
  - id: transport
    content: Extend existing transport with workflow commands and durable receipt
    status: completed
  - id: triggers
    content: Implement authorized manual, webhook and cron dispatch with dedupe
    status: completed
isProject: false
---

# Mastra dispatch

## Execution Notes

Implement the authoritative user requirements recorded in this session. Baseline upstream/main 8a86918. Native Mastra runs on workers only. Git plugins are explicitly trusted executable code; no central imports. Definitions and config references use workspace SharedOwner rows; secrets remain in private local files. Preserve legacy pipelines with documented migration.

## Constraints

No release, deployment or merge to main. No custom orchestration engine. Pin immutable Git commits and exact Mastra versions. Never replay uncertain side effects automatically. Root owns shared contracts and integration hotspots.

## Operator Guidance

Dependency edges are supplied by .codex/plans/graph.sh. Leaves must not spawn. Read orchestration.md for ownership. Verify focused tests before integration; final required commands are npm run check, npm run test:e2e and npm run test:standalone.
