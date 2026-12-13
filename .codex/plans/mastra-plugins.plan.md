---
name: mastra-plugins
overview: Implement trusted Git plugin installation and native Mastra execution
todos:
  - id: loader
    content: Implement manifest, Git revision cache, registry and Git fixtures
    status: completed
  - id: compiler
    content: Compile JSON into native Mastra workflows and persist worker runs
    status: completed
isProject: false
---

# Mastra plugins

## Execution Notes

Implement the authoritative user requirements recorded in this session. Baseline upstream/main 8a86918. Native Mastra runs on workers only. Git plugins are explicitly trusted executable code; no central imports. Definitions and config references use workspace SharedOwner rows; secrets remain in private local files. Preserve legacy pipelines with documented migration.

## Constraints

No release, deployment or merge to main. No custom orchestration engine. Pin immutable Git commits and exact Mastra versions. Never replay uncertain side effects automatically. Root owns shared contracts and integration hotspots.

## Operator Guidance

Dependency edges are supplied by .codex/plans/graph.sh. Leaves must not spawn. Read orchestration.md for ownership. Verify focused tests before integration; final required commands are npm run check, npm run test:e2e and npm run test:standalone.
