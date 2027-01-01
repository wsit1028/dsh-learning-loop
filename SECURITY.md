# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| Earlier pre-release snapshots | No |

Only the current `0.1.x` line receives security fixes. The supported DeepSeek Harness range is declared in `package.json` (`engines.dsh`); see the README for the versions that were manually verified.

## Reporting a vulnerability

Please do **not** open a public issue for a suspected vulnerability, and never include API keys, access tokens, memory contents, skill files, or private conversation text in a report.

Use GitHub's private vulnerability reporting:

<https://github.com/wsit1028/dsh-learning-loop/security/advisories/new>

If private reporting is unavailable, open a minimal issue asking for a private contact channel and share only the affected version and the general category of the problem.

A useful report includes:

- the affected `dsh-learning-loop`, DSH, and Node.js versions;
- the affected surface (memory/skill tool, background review, curator, panel route, client UI, packaging);
- steps to reproduce on a disposable profile or test data;
- the impact you believe is possible;
- redacted logs or screenshots.

## Security model and scope

- **Local data.** Memory, skills, audit records, review records, pending writes, backups and panel settings are stored as files under the DSH home directory and the project's `.dsh` directory. The plugin has no server of its own, no telemetry, and no runtime npm dependencies. Model calls go through the Host's configured LLM provider and are subject to that provider's terms.
- **Host routes.** Panel routes are mounted through the Host web server and rely on the Host's `webserver/authorize` policy (`auth: 'required'`). Workspace selection is restricted to the Host's workspace list. Settings and approval actions are user-side routes and are not exposed as agent tools.
- **Background agents.** Background review and LLM consolidation run as hidden side agents limited to the memory and skill tools. Writes from those agents pass through the staging gate by default. Disabling `writeApproval` or setting `autoWrite: false` changes that boundary; review the settings before doing so.
- **Credential scanning is heuristic.** The plugin rejects common credential-shaped strings, but this is not a guarantee that every secret can be detected. Do not ask agents to store secrets, tokens, passwords, or private keys in memory or skills. Prompt-injection style content can still be written if it passes the checks; review staged writes before approving them.
- **Third-party skills.** The plugin manages user-authored skill files; it does not audit the commands or scripts inside them. Review a skill before running its instructions or helper scripts.

## Release integrity

Release tarballs are produced by `npm pack` from a clean checkout after `npm run verify`. Checksums (`.tgz.sha256`) are attached to GitHub Releases. Verify the checksum before installing an artifact obtained outside npm or the official GitHub repository.
