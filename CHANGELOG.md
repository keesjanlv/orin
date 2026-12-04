# Changelog

## 0.2.0

- `orin explain <rule>`: why a rule exists and what to do instead of loosening the guardrail.
- `--sarif`: SARIF 2.1.0 output, ready for GitHub code scanning.
- Every finding now ends with its rule id, and a failing run points at `orin explain`.
- Clearer wording when exactly one guardrail was loosened.

## 0.1.0

- First release: 21 rules across tests, type and lint checks, CI and git hooks, secrets and agent access, and dependencies.
- Modes for uncommitted changes, `--base`, `--staged` and `--stdin`; JSON output; Claude Code Stop hook; GitHub annotations.
