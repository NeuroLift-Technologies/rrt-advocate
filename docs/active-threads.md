# Active Threads — `rrt-advocate`

**Governance Standard**: ORG-DEV-OTOI-1.0.2
**Last Updated**: 2026-11-29

> ⚠️ All agents MUST read this file before starting any work (OTOI Section 4.1 Step 4).
> Do not start a thread that duplicates or conflicts with an in-progress item below.

---

## Active Threads

| Thread ID | Description | Agent | Branch | Status | Started |
|---|---|---|---|---|---|
| THREAD-010 | [Issue #55](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/55) Phase 1 recovery and audit | Codex | `codex/issue-55-phase-1` | Included in [PR #56](https://github.com/NeuroLift-Technologies/rrt-advocate/pull/56) | 2026-11-28 |
| THREAD-011 | [Issue #55](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/55) Phase 2 TypeScript orchestration and fusion | Codex | `codex/issue-55-phase-2` | Included in PR #56 | 2026-11-28 |
| THREAD-012 | [Issue #55](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/55) Phase 3 Worker and consent UI integration | Codex | `codex/issue-55-phase-3` | Included in PR #56 | 2026-11-29 |
| THREAD-013 | [Issue #55](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/55) Phase 4 ASFDK model coaching and SDL routing | Codex | `codex/issue-55-phase-4` | Review follow-up in PR #56 and [ASFDK #45](https://github.com/NeuroLift-Technologies/asfdk/pull/45) | 2026-11-29 |

---

## Pending Review (Open PRs — Blocked Pending Joshua Approval)

| PR | Title | Agent | Status | Notes |
|---|---|---|---|---|
| [#56](https://github.com/NeuroLift-Technologies/rrt-advocate/pull/56) | Restore persona fusion and add Phase 4 model coaching | Codex | Review follow-up | Source merge requires Joshua's approval. [Escalation #57](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/57) tracks the separate production clearance. |

> **Architectural PRs #7–#10** (crisis-intervention protective layer) are all resolved: **#10 ✅ merged** (2026-04-21); **#7, #8, #9 ❌ closed** (superseded). Per OTOI Section 8, architectural changes require Joshua W. Dorsey, Sr.'s explicit approval before merge.

---

## Completed Threads

| Thread ID | Description | Agent | Branch | Status | Started | Completed |
|---|---|---|---|---|---|---|
| THREAD-001 | Add governance scaffolding (OTOI compliance) | Copilot | `copilot/review-repo-and-prs` | ✅ Merged (PR #11) | 2026-04-04 | 2026-04-05 |
| THREAD-002 | Refresh governance and integration docs post-PR #11 | Cursor Automation | `cursor/documentation-automation-system-da4b` | ✅ Completed | 2026-04-05 | 2026-04-05 |
| THREAD-003 | OTOI 1.0.2 governance upgrade + TypeScript Crisis Detection Engine npm package (prepare-only) | Claude | `claude/asfdk-typescript-governance-v3waxj` | ✅ Merged (PR #28) | 2026-06-17 | 2026-06-17 |
| THREAD-004 | Add Apache-2.0 LICENSE for code components + license metadata; PR/branch cleanup | Claude (Claude Code) | `chore/add-license-apache-2.0` | ✅ Completed | 2026-06-22 | 2026-06-22 |
| THREAD-005 | Documentation automation follow-up for Dependabot Wrangler PR #27 | GPT-5.5/Cursor | `cursor/engineering-documentation-updates-bb4d` | ✅ Completed | 2026-06-22 | 2026-06-22 |
| THREAD-006 | Documentation automation follow-up for PR #31 Worker assistant workflow docs | GPT-5.5/Cursor | `cursor/engineering-documentation-updates-ea95` | ✅ Merged ([PR #34](https://github.com/NeuroLift-Technologies/rrt-advocate/pull/34)) | 2026-06-22 | 2026-06-22 |
| THREAD-007 | Document mixed license surfaces after PR #32 Apache-2.0 metadata update | Cursor Automation (GPT-5.5) | `cursor/engineering-documentation-updates-d03e` | ✅ Completed | 2026-06-22 | 2026-06-22 |
| THREAD-008 | Retire the historical archive and repair repository navigation validation | Codex | `codex/retire-rrt-archive` | ✅ Merged ([PR #51](https://github.com/NeuroLift-Technologies/rrt-advocate/pull/51)) | 2026-11-22 | 2026-11-22 |
| THREAD-009 | Consolidate the README, introduce the canonical persona specification, and repair the nltotoi.json beacon | Vibe | `docs/rrt-advocate-identity` | ✅ Merged ([PR #54](https://github.com/NeuroLift-Technologies/rrt-advocate/pull/54)) | 2026-11-28 | 2026-11-28 ET |

---

## How to Use This File

- **Before starting work**: Check for conflicts with Active Threads above
- **When starting a thread**: Add a row to Active Threads
- **When completing a thread**: Move row to Completed Threads with final date
- **When blocking**: Update Status to ⏸️ and add notes
