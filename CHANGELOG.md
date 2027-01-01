# Changelog

All notable changes to `dsh-learning-loop` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2027-01-02

First public release.

### Added

- **Structured long-term memory**: JSONL records in `user` (global) and `workspace` (project-local) scopes with stable ids, kinds (`fact`, `preference`, `rule`, `lesson`, `procedure`, `state`, `note`), tags, importance, usage counters, `supersedes` correction chains, soft deletion and optional expiry. Existing `USER.md` and workspace `MEMORY.md` files are migrated on first read and left in place.
- **Memory tool and recall**: `memory` tool with `read`, `search`, `get`, `add`, `update`, `replace`, and `remove`; session-start summaries, per-step lexical/keyword-IDF recall, token-budgeted injection as source-marked background data, and always-injected `rule` entries.
- **Evidence-gated learning policy**: one shared policy module for guidance, `/reflect`, automatic review, curator consolidation, and tool descriptions. It defines what counts as evidence, routes facts/preferences to memory and repeatable workflows to skills, rejects duplicate content across scopes, and records one evidence-backed heuristic as a `lesson`.
- **Reusable skills with quality hints**: `skill_manage` tool (`list` with optional `query`, `read`, `create`, `patch`, `delete`, `write_file`, `remove_file`) for tracked user and project skills. Successful writes append non-blocking authoring hints for descriptions, structure, verification steps, narrative dates, oversized bodies, and near-duplicate skills. New skills record their `createdBy` provenance.
- **LLM summaries**: one background model call after a successful memory add/update/replace or skill create/patch generates a short memory `summary` or updates the skill description in `SKILL.md` and the Curator entry. The target language follows DSH's language setting; model, character limit and timeout are configurable. Summaries are enabled by default, capped at two concurrent calls, and never roll back a write.
- **Background review and staging**: a hidden side agent is started after every `review.everyTurns` completed primary-session turns, receives a capped transcript, and is restricted to `memory` and `skill_manage`. Background writes can be blocked (`autoWrite: false`) or staged in `pending.json` for `/curator pending`, `/curator approve`, and `/curator reject` (`writeApproval: true` by default). Every write path scans for credential-like content and writes an audit trail.
- **Curator**: tracked user skills move from `active` to `stale` to `archived` (moved under `~/.dsh/skills/.archive/`, never deleted automatically). Supports `pin`, `lock`, `restore`, `forget`, backups, rollback, audit, and optional LLM-assisted consolidation (`curator.llmConsolidation: false` by default).
- **Management panel**: a "Learning loop" sidebar panel with Pending, Reviews, Memory, Skills, Audit, and Settings tabs; workspace selector; read-only memory and skill inspection; pending-approval actions; and validated settings with linked model dropdowns and help tooltips. The Client talks only to authenticated Host HTTP routes under `/learning-loop/api/`.
- **Project engineering**: npm `check`, `test`, `verify` and `prepublishOnly` scripts; a dependency-free release check; Node 20/22/24 CI on Ubuntu and Windows; bilingual installation, version, data-retention, privacy and cost documentation; `SECURITY.md` and `CONTRIBUTING.md`.

### Changed

- Renamed the package from `@local/dsh-learning-loop` to the public npm name `dsh-learning-loop`; the Cordis row and Client module id now match the package name.
- Expanded README configuration, review-policy, and Hermes fusion documentation; `docs/HERMES-FUSION.md` records the upstream research, adopted rules and deliberately deferred work.

### Security

- Plugin routes keep the Host's `auth: 'required'` policy; workspace parameters are limited to the allowlisted workspace list. Approval, rejection, and settings updates remain user actions and are not exposed as agent tools.
- The package has no runtime npm dependencies, runs no install scripts, and contains no telemetry or third-party network endpoints. Model calls use only the configured DSH LLM provider; see the privacy and cost section of the README.

[0.1.0]: https://github.com/wsit1028/dsh-learning-loop/releases/tag/v0.1.0
