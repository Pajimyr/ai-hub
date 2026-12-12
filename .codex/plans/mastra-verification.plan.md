---
name: mastra-verification
overview: Integrate and independently review implementation and packaging
todos:
  - id: review
    content: Independent security and correctness review
    status: completed
  - id: checks
    content: Run check, e2e, standalone and relevant Electron checks
    status: completed
  - id: publish
    content: Document evidence and limitations, commit and push feature branch
    status: in_progress
isProject: false
---

# Mastra verification

## Execution Notes

Implement the authoritative user requirements recorded in this session. Baseline upstream/main 8a86918. Native Mastra runs on workers only. Git plugins are explicitly trusted executable code; no central imports. Definitions and config references use workspace SharedOwner rows; secrets remain in private local files. Preserve legacy pipelines with documented migration.

## Constraints

No release, deployment or merge to main. No custom orchestration engine. Pin immutable Git commits and exact Mastra versions. Never replay uncertain side effects automatically. Root owns shared contracts and integration hotspots.

## Operator Guidance

Dependency edges are supplied by .codex/plans/graph.sh. Leaves must not spawn. Read orchestration.md for ownership. Verify focused tests before integration; final required commands are npm run check, npm run test:e2e and npm run test:standalone.
