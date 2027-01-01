# Learning loop

[English](README.md) | [中文](README.zh.md)

[![CI](https://github.com/wsit1028/dsh-learning-loop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wsit1028/dsh-learning-loop/actions/workflows/ci.yml)

A DeepSeek Harness bundle for structured long-term memory, reusable skills, staged background learning reviews, and curator lifecycle management. It keeps the Hermes-style learning loop as its differentiator instead of becoming a general-purpose vector memory panel.

## Installation

`dsh-learning-loop` is a DSH bundle. Install it into the profile that boots your DSH app, then enable the bundle. The **Plugins** page in DSH Desktop/Web accepts a package name, a Git address, a tarball, or an absolute local path and uses DSH's managed package manager.

### Install from npm

When published, the package is `dsh-learning-loop` on npm (<https://www.npmjs.com/package/dsh-learning-loop>). Install the release with the DSH CLI:

```sh
dsh plugin --profile desktop add dsh-learning-loop
```

Or open **Plugins → Add plugin**, enter `dsh-learning-loop`, choose a registry, and install. Pin a version with `dsh-learning-loop@0.1.0`. A registry install uses the prebuilt files and needs no build step or build-script approval.

`dsh plugin` forwards to `pnpm`, so `pnpm` must be on `PATH` for the CLI form. The Desktop **Plugins** page uses the app's own package manager. Replace `desktop` with your profile name if it differs.

### Install from GitHub

```sh
dsh plugin --profile desktop add github:wsit1028/dsh-learning-loop
```

In **Plugins → Add plugin**, both `github:wsit1028/dsh-learning-loop` and `https://github.com/wsit1028/dsh-learning-loop.git` are accepted. To pin a commit, append `#<full-commit-sha>` to the `github:` form. The package is plain JavaScript with no build or `prepare` step, so GitHub installs need no build-script approval. Repository: <https://github.com/wsit1028/dsh-learning-loop>.

### Install from a local tarball or checkout

From a clone of this repository, build the tarball and install it:

```sh
npm pack
dsh plugin --profile desktop add ./dsh-learning-loop-0.1.0.tgz
```

Without the CLI, open **Plugins → Add plugin** and enter the absolute path to the `.tgz` file. For development against a live checkout, install the absolute directory instead; DSH links it and picks up changed files on recomposition:

```sh
dsh plugin --profile desktop add /absolute/path/to/dsh-learning-loop
```

On Windows a directory path looks like `E:\path\to\dsh-learning-loop`. Run `npm pack --dry-run` to inspect what the tarball will contain.

### Enable and verify

A successful install normally selects and enables the bundle. If DSH reports that a restart is required, restart the app. Then:

1. Open **Plugins** and confirm **Learning loop** is installed and switched on. If installation left it off, switch it on.
2. Open the **Learning loop** entry in the sidebar; its management panel should load.
3. In a session, run `/curator status` (and optionally `/curator memory`). The commands and tools appear once the plugin's Host row is active.

If you previously installed the local development name `@local/dsh-learning-loop`, remove that bundle first (in **Plugins**, or with `dsh plugin --profile desktop remove @local/dsh-learning-loop`), then install `dsh-learning-loop`. Both names share the same data directory and skills, and removing the old package leaves them intact.

## Supported versions

| Component | Declared / supported | Verified in this release |
| --- | --- | --- |
| DeepSeek Harness | `^0.4.0-rc.2` (`engines.dsh`) | 0.4.0-rc.2 on Windows Desktop (manual) |
| Node.js (checks, tests and packaging only) | `>=20` (`engines.node`) | CI: Node 20, 22 and 24 on Ubuntu and Windows |
| npm runtime dependencies | none | — |

DSH enforces `engines.dsh` during install and startup and refuses versions outside the range. The range allows later 0.4.x releases, but only 0.4.0-rc.2 was manually exercised in this release pass. The plugin uses optional Host services (`tools`, `commands`, `agents`, `skills`, `webServer`, `llm`, `agentDefaultModel`, `settings`); when one is absent, only the affected feature is unavailable or degraded. Node.js is not a runtime requirement for DSH users: the plugin runs inside DSH with the runtime shipped with it. Node 20 or newer is needed only to run the checks/tests and `npm pack`.

## What it adds

- **Structured memory (JSONL records)** per scope:
  - `user`: global across projects (`~/.dsh/learning-loop/memory.jsonl`).
  - `workspace`: project-local (`<projectRoot>/.dsh/learning/memory.jsonl`).
- Records have a stable `id`, `scope`, `kind` (`fact`, `preference`, `rule`, `lesson`, `procedure`, `state`, `note`), `content`, an optional LLM-generated `summary`, `tags`, `importance`, `createdAt`, `updatedAt`, `lastUsedAt`, `useCount`, `viewCount`, `supersedes`, `supersededBy`, `deletedAt`, `expiresAt`, `origin`.
  - Corrections create a new version referenced by `supersedes`; old records are retained. `remove` is a soft delete.
  - Duplicate active content in the same scope is rejected before write; credential-like content is blocked; per-scope character limits are enforced.
  - Existing `USER.md` / workspace `MEMORY.md` files are migrated on first read into `memory.jsonl` (legacy files are left in place).
- **Lexical recall and token-budgeted injection**:
  - Session start: a summary of active entries (short summaries + ids).
  - Every step: topK keyword/IDF recall for the user-authored messages of that step.
  - Dynamic context is injected as source-marked `user` messages through `agent/pre-step` (`source.kind = "plugin:learning-loop"`, `form = "recall"`), with a fixed "not the user request" prefix. This survives a `complete: true` persona preset that would discard system-prompt sections.
  - Short summaries with ids are returned; `memory action="get" id=...` fetches full text. Per-session deduplication avoids re-injecting the same record; injected entries update access counts.
  - `kind: "rule"` entries stay in the `learning-loop:rules` system-prompt section (also with the auto-injected prefix).
- **`memory` tool**: `read`, `search`, `get`, `add`, `update`, `replace`, `remove`. Foreground writes apply immediately after validation/scanning.
- **`skill_manage` tool**: `list`, `read`, `create`, `patch`, `delete`, `write_file`, `remove_file`, tracked by `/curator`.
- **Hermes-style learning policy (fusion upgrade)**: the injected guidance, `/reflect`, automatic review, curator consolidation prompt and tool descriptions now share one `lib/learning-policy.js` module:
  - a skill change needs evidence from THIS conversation (a user correction, a failure you actually fixed, or a skill proven wrong/incomplete); one-off instructions, temporary failures and untested attempts are not evidence;
  - routing: durable facts/preferences/project conventions → memory; hard standing constraints → `rule`; a single evidence-backed heuristic → the new `lesson` kind ("When X, do Y; because Z"); a repeatable multi-step workflow → skill;
  - one fact belongs in one scope: `add` and content-changing `update`/`replace` check the other scope and reject exact duplicates with the existing id, preventing duplicate user/workspace injection;
  - reflection first identifies the experience and its evidence, then routes it to memory/lesson/skill; when nothing durable was learned it says `Nothing to save.`;
  - sources, comparison and deliberately deferred items: [docs/HERMES-FUSION.md](docs/HERMES-FUSION.md).
- **Skill quality hints and search**: `skill_manage create/patch` appends `Authoring hints (advisory)` to the successful result (never blocking) for descriptions over ~160 characters, a missing trigger sentence, missing headings/When to use/Verification, dates or ticket narratives, an oversized body, and near-duplicate descriptions of existing skills (suggest reading/patching them instead). `skill_manage list` accepts an optional `query` filter over name/description/source; newly created tracked skills record `createdBy` provenance (`foreground`/`side`/`approved`) in `state.json`.
- **LLM summary generation**: after a model adds or updates a memory entry, or creates or patches a skill successfully, one background model call writes a short summary. The target language follows the current DSH language setting (when no preference is set, the host system locale is used; this process is usually `zh-CN`). By default the DSH default model is used; a dedicated model can be chosen in Settings. Memory summaries are stored in the record's `summary` field and used for recall, search and the panel (without one, the first 160 characters of content remain the fallback). Skill summaries replace the `description` in `SKILL.md` and are stored as `summary` in the Curator entry, so the skill catalog updates. Summaries are on by default, limited to two concurrent calls, and never block writes. Timeouts, model failures, or a changed target (deleted, superseded, patched) skip the summary without rolling back the write. Existing entries without a generated summary keep the local fallback until they are updated.
- **Automatic background review**: after every `review.everyTurns` completed turns in a primary session, a hidden side agent receives a capped transcript and is restricted to `memory` and `skill_manage`. It follows the parent model by default; `review.provider` + `review.model` route elsewhere. Manual `/reflect [focus]` queues a main-agent reflection turn.
- **Staged writes and audit**:
  - Writes made by background side agents go through a gate. With `review.autoWrite: false` they are blocked. With `review.writeApproval: true` (default) they are stored in `pending.json` instead of being applied.
  - `/curator pending`, `/curator approve <id|all>`, `/curator reject <id|all>` review user-side staged memory/skill changes.
  - Credential-like patterns are rejected for every write (foreground and background). Writes, approvals, rejections, review runs, injection and curator actions are recorded in `audit.jsonl`.
- **Curator**: state.json tracked user skills; stale after 14 days, archived after 30 (moved to `~/.dsh/skills/.archive/`, never deleted automatically); pin/lock/restore/forget; backups before mutating runs and rollback. Optional `curator.llmConsolidation` runs a side agent restricted to tracked user skills (only `skill_manage`), backed up first.
- **Management panel (Phase 4)**: a sidebar "Learning loop" entry opens a `main` panel built with React and registered through host Slots, using `--dsw-alias-*` theme tokens and `ctx.locale` Chinese/English copy.
  - The header shows background writes, write approval, automatic review, curator state, pending count, and active memory count, with a workspace selector and manual refresh (silent refresh every 15 seconds, paused while the page is hidden).
  - Tabs: **Pending** (summary, target, restriction, full arguments preview, single approve/reject, approve-all/reject-all with confirmation, per-item failure reasons with failed entries kept pending), **Reviews**, **Memory** (health/channels/budgets/files, keyword search with summaries, read-only full entry and metadata), **Skills** (tracked skill state and telemetry, read-only), **Audit** (recent entries), and **Settings**.
  - **Settings** edits automatic review (enabled, every N turns, background writes, stage background writes for approval, review provider/model, transcript cap, timeout, prompt), summary generation (enabled, summary provider/model, max characters, timeout), memory injection channels (enabled, token budget, topK, prompts), character limits, curator (enabled, interval, stale/archive days, backup count, automatic consolidation and prompt), the skill body soft limit, and the `/reflect` prompt. Provider and model are linked dropdowns fed by the host's live model catalog (`llm.listProviders()` / `llm.listModels()`): choose "Follow the main model (not fixed)" for review or "Follow the default model (not fixed)" for summaries, pick a provider, and the model list switches to that provider with an available model preselected — no typing. A saved value missing from the current catalog is still shown and marked. Changes are saved to `settings.json`, apply immediately, and survive reloads. Every parameter has a `?` hover/focus tooltip describing what it does, its default, and its risks.
  - The Client reads only the Host HTTP API in `lib/routes.js`, never data files directly. Every route keeps the host's `auth: 'required'` policy, and approve/reject and settings updates remain user actions that are never exposed as agent tools.
- **Native DSH architecture**: internal modules under `lib/`; optional capabilities use `ctx.inject` lazily for tools, systemPrompt, commands, agents, skills, webServer; each registration is wrapped so one failing subsystem degrades only itself. Still one package / one Loader entry (`cordis.patch.yml`); `dsh.client` in `package.json` points at the same package's `client.js`.

## Configuration

Existing Phase 1-3 fields keep their previous defaults; new fields are additive:

```yaml
- id: learning-loop
  name: 'dsh-learning-loop'
  config:
    userCharLimit: 1375
    workspaceCharLimit: 2200
    skillBodySoftLimit: 24000
    memory:
      sessionSummary:
        enabled: true
        tokenBudget: 500
        prompt: ''          # optional template; supports {{entries}}
      recall:
        enabled: true
        topK: 5
        tokenBudget: 400
        prompt: ''          # optional template; supports {{entries}}
      rules:
        enabled: true
        tokenBudget: 300
        prompt: ''          # optional template; supports {{entries}}
    reflect:
      prompt: ''            # optional replacement for the /reflect prompt
    summary:
      enabled: true
      provider: ''          # leave provider and model empty to follow the DSH default model (agentDefaultModel)
      model: ''
      maxChars: 80          # 20-140
      timeoutMs: 15000      # 1000-120000 ms
    review:
      enabled: true
      everyTurns: 10
      provider: ''          # empty + model empty = follow the main model
      model: ''
      maxTranscriptChars: 24000
      timeoutMs: 180000
      autoWrite: true       # false = background side agents cannot write
      writeApproval: true   # true = background writes are staged in pending.json
      prompt: ''            # optional review prompt; supports {{transcript}}
    curator:
      enabled: true
      intervalHours: 168
      staleAfterDays: 14
      archiveAfterDays: 30
      backupKeep: 5
      llmConsolidation: false
      consolidationPrompt: ''
```

`prompt` fields left empty use the built-in text. `{{entries}}` inserts rendered memory lines; `{{transcript}}` inserts the review transcript.

## Commands

- `/reflect [focus]`
- `/curator`:
  - `status`, `list`, `reviews`, `pending`
  - `approve <id|all>`, `reject <id|all>`
  - `run [--dry-run]`, `pause`, `resume`
  - `pin <skill>`, `unpin <skill>`, `lock <skill>`, `unlock <skill>`
  - `restore <skill>`, `forget <skill>`
  - `backup`, `backups`, `rollback [backup-id]`
  - `consolidate` (explicit manual start; automatic runs follow `curator.llmConsolidation`)
  - `audit [n]`, `memory`

## Management panel (Phase 4)

Open it from the "Learning loop" sidebar entry. No extra service or installation step is needed.

- **Read-only routes** (`GET`, all under `/learning-loop/api/`): `snapshot`, `workspaces`, `memory/status`, `memory/search`, `memory/get`, `pending`, `reviews`, `audit`, `skills`, `settings`, and `models`. `snapshot` carries pending summaries only; full change arguments are returned by `pending` when details are expanded; `settings` returns the complete current settings and override state; `models` returns the current provider/model groups and any provider listing failures.
- **User actions** (`Content-Type: application/json`): `POST pending/approve` and `POST pending/reject` with `{ "id": "pend_..." }` or `{ "all": true }` (64 KiB body cap), sharing the same gate implementation and audit trail as `/curator approve|reject`; `PUT settings` with `{ "settings": {...} }` (512 KiB body cap) saving overrides that apply immediately; and `POST settings/reset`, which removes panel overrides and restores configuration values.
- **Security boundary**: routes rely on the host's `webserver/authorize` (Host/Origin and login checks). A workspace parameter must be an id from the `workspaces` list or a canonical directory on that allowlist; arbitrary paths are refused. UI memory reads do not increment access counters; only model injection and `memory get` do.
- **Settings and when they apply**: panel settings are stored in a `settings.json` overlay on top of the Cordis config. Saves are strictly validated for types, bounds, and related fields (for example `review.provider` and `review.model` must be selected together, and the archive age cannot be smaller than the stale age) and mutate the live settings object in place. Services pick up new values on their next read: `writeApproval`, review interval, model routing, and channel switches/budgets apply on the next turn or trigger without interrupting an in-flight review. Choosing "Follow the main model" clears both provider and model. With panel `writeApproval` off and background writes enabled, background writes apply directly — make sure you trust the review model first. `POST settings/reset` removes the overlay and restores config values. A corrupt `settings.json` is ignored with a notice in the panel and is replaced by the next save. If the model catalog cannot be read, the page says so and keeps "Follow the main model"/the saved selection; it never falls back to free-text input.
- **Current scope**: P0 pending approval and status overview, M3 read-only memory/audit views, and M5 settings/prompt editing. Skills are displayed with state and telemetry, while pin/lock/restore/forget/backup/rollback remain in `/curator`. See [docs/PHASE4.md](docs/PHASE4.md).

## Data locations

- Data directory: `~/.dsh/learning-loop/` by default in Desktop (or `$DSH_PROFILE_DIR/learning-loop/` when that variable is visible to the Host process). It contains `memory.jsonl`, `state.json`, `pending.json`, `audit.jsonl`, `reviews/`, `curator-backups/`, `locks/`, the panel's `settings.json` overlay if any, and migrated `USER.md` if any.
- Workspace memory: `<projectRoot>/.dsh/learning/memory.jsonl` (legacy `MEMORY.md` beside it is migrated and left in place).
- Project skills: `<projectRoot>/.dsh/skills/<name>/SKILL.md`; user skills: `~/.dsh/skills/<name>/SKILL.md`; archive: `~/.dsh/skills/.archive/<name>/`.

## Data retention and uninstall

Disabling or uninstalling the bundle removes its tools, commands, prompt guidance and panel; it does not delete data. The package has no uninstall hook. The following stay on disk and are reused after reinstalling:

- The data directory above: `state.json`, `memory.jsonl`, `audit.jsonl`, `pending.json`, `reviews/`, `curator-backups/`, `locks/`, the panel `settings.json` if saved, and a migrated legacy `USER.md` (the legacy file is kept).
- User memory and workspace memory, including superseded versions, soft-deleted records, and the legacy `MEMORY.md` beside the workspace file.
- User skills under `~/.dsh/skills/<name>/`, archived user skills under `~/.dsh/skills/.archive/<name>/`, and project skills under `<projectRoot>/.dsh/skills/<name>/`.
- Pending writes, review history, audit records and curator backups in the data directory.

To disable the plugin, switch **Learning loop** off in **Plugins**. To uninstall it, use **Remove** on its Plugins page or run:

```sh
dsh plugin --profile desktop remove dsh-learning-loop
```

Removing the package does not remove any of the data above. To delete it permanently, back up anything you want to keep first, then remove only the paths you own, for example (review every path before running):

```powershell
Remove-Item -Recurse -Force "$HOME\.dsh\learning-loop"
# User skills created through this plugin; repeat per skill you want to delete:
Remove-Item -Recurse -Force "$HOME\.dsh\skills\<skill-name>"
Remove-Item -Recurse -Force "$HOME\.dsh\skills\.archive\<skill-name>"
# Per-project data and skills:
Remove-Item -Recurse -Force "<projectRoot>\.dsh\learning"
Remove-Item -Recurse -Force "<projectRoot>\.dsh\skills\<skill-name>"
```

Do not delete all of `~/.dsh/skills` or `~/.dsh` unless you intend to remove other plugins' data and skills too. Data written under the old local name `@local/dsh-learning-loop` lives in these same locations.

## Privacy and cost

The plugin keeps its data on the local machine. It has no telemetry, analytics or network endpoints of its own; model traffic goes through the Host's configured LLM provider, which may be a third party. Some features are enabled by default and can create **additional model calls and charges**:

- **LLM summaries** (`summary.enabled: true` by default). After a successful memory `add`/`update`/`replace`, the memory content (up to 4,000 characters) plus its kind and tags is sent to the summary model. After a successful skill `create`/`patch`, the skill name and skill file (up to 8,000 characters) are sent. For memory, the answer is stored as `summary`; for skills, it replaces the description in `SKILL.md` and updates the Curator summary. The model defaults to DSH's default model (`agentDefaultModel`) unless `summary.provider` and `summary.model` select another. Set `summary.enabled: false` to stop these calls.
- **Automatic background review** (`review.enabled: true`, `review.everyTurns: 10` by default). A hidden side agent starts after the configured number of completed primary-session turns. It receives the review instructions and the recent conversation transcript, capped at `review.maxTranscriptChars` (24,000 characters by default), and has access to the `memory` and `skill_manage` tools, so memory and skill content it reads also becomes part of its model context. It follows the parent model unless `review.provider`/`review.model` select another. This is an extra model call and can recur during long sessions. `review.autoWrite` and `review.writeApproval` control whether the side agent may write or must stage writes; they do **not** turn off the review model call. Set `review.enabled: false` to disable automatic reviews. `/reflect` is manual and invokes the main model when you run it.
- **Curator LLM consolidation** (`curator.llmConsolidation: false` by default). When enabled, scheduled Curator runs or a manual `/curator consolidate` may start a hidden side agent to read and edit tracked user skills; its context includes skill metadata and the skills it reads. Ordinary Curator maintenance (staleness, archival, pinning, backups) is local and does not call a model. `/curator run` performs only local maintenance.
- **Model provider settings.** Any provider/model selected for summaries or reviews is used through DSH; that provider's terms and data-retention policy apply. Summary, review and Curator options are available under **Learning loop → Settings**.

To avoid extra model spend while keeping memory, skills and local curation, turn off `summary.enabled` and `review.enabled`, leave `curator.llmConsolidation` off, and avoid `/reflect` and `/curator consolidate`. Memory and skill tools, recall, staging approval, audit and local Curator operations keep working locally. Do not store secrets, credentials or sensitive personal data in memory or skills; the credential scan is heuristic.

## Limits

- Not implemented by design: vector backend installer/embeddings, 3D memory graph, rule script VM, complex scope catalog/grants. The management panel currently covers pending approval, status overview, memory search/details, review records, read-only skills, audit, and settings/prompt editing; skill lifecycle actions (pin/lock/restore/forget/backup/rollback/run) have not moved into the UI yet and remain in `/curator`. See [docs/PHASE4.md](docs/PHASE4.md).
- Foreground writes are immediate; only background side-agent writes are staged. Credential scanning is heuristic, not a guarantee.
- Recall dedup is per live session: once a record was injected it is not repeated in that session, including after compaction. Turn counters and dedup state reset when the plugin reloads.
- Review/consolidation require the `agents` service. At most one automatic review runs at a time; stale locks are broken after 15 seconds.
- Curator lifecycle applies only to tracked user-scope skills. `/curator pin|lock|restore|forget` operate on those entries.
- Skill usage telemetry counts built-in `skill` tool loads and `skill_manage` read/patch; explicit `/skill-name` user invocation and direct file reads are not counted.
- Automatic review/consolidation side sessions are persisted hidden sessions (`origin: "side"`). History records store actions/summaries, not full prompts.
- Helper files are limited to `references/`, `templates/`, and `scripts/` under a managed skill.

## Development

Requires Node.js 20 or newer. The tests use a simulated Host runtime, temporary data directories, and no network, DSH installation or API keys.

```sh
npm ci
npm run check        # manifest, exports, locale, patch/client identity, syntax checks
npm test             # full suite; equivalent to node tests/learning-loop.test.mjs
npm run verify       # check + tests; also runs before npm publish (prepublishOnly)
npm pack --dry-run   # inspect the published package contents
```

GitHub Actions runs `npm run verify` and `npm pack --dry-run` on Ubuntu and Windows with Node 20, 22 and 24. See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

Tests cover structured memory and migration, lexical recall and pre-step injection, prompts/channel switches, staged review writes with approval/rejection, credential blocking, autoWrite/writeApproval toggles, curator lifecycle/pin/lock/restore/forget/backup/rollback, consolidation restrictions, audits, the Hermes-style learning policy and skill quality hints, LLM summary generation, the Phase 4 Host routes (auth policy, method/JSON/size validation, workspace allowlist, memory search/details, single and batch approve/reject, audit), the panel API, and settings management (strict validation, overlay persistence, live application, reload loading, restoring configuration values, and corrupt-file fallback).

## Versioning and releases

- Current version: **0.1.0**, the first public release. Notable changes are recorded in [CHANGELOG.md](CHANGELOG.md).
- Versioning follows [Semantic Versioning](https://semver.org/). DSH compatibility is declared in `engines.dsh` and checked by DSH at install and startup.
- npm package page: <https://www.npmjs.com/package/dsh-learning-loop>.
- Source, issues and releases: <https://github.com/wsit1028/dsh-learning-loop> and <https://github.com/wsit1028/dsh-learning-loop/releases>.
- Release artifacts: the GitHub Release carries the packed `dsh-learning-loop-0.1.0.tgz` and its `.sha256` checksum. Verify the checksum before installing an artifact obtained outside npm or the official repository.
- Security reports: follow [SECURITY.md](SECURITY.md) and use private vulnerability reporting; do not open a public issue with sensitive details.

## License

MIT
