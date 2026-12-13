#!/bin/sh
workflow_graph_script=${PLAN_GRAPH_SCRIPT:-"$HOME/.codex/skills/plan-graph/scripts/plan_graph.py"}
exec python3 "$workflow_graph_script" "$@" --state-dir .codex/plan-graphs --plans-root .codex/plans --glob 'mastra-*.plan.md' --depends mastra-foundation:mastra-plugins --depends mastra-foundation:mastra-data --depends mastra-foundation:mastra-dispatch --depends mastra-foundation:mastra-frontend --depends mastra-plugins:mastra-verification --depends mastra-data:mastra-verification --depends mastra-dispatch:mastra-verification --depends mastra-frontend:mastra-verification
