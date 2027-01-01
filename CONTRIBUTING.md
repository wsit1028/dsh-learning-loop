# Contributing

Thanks for improving `dsh-learning-loop`.

## Development setup

Requirements:

- Node.js 20 or newer (CI runs Node 20, 22, and 24).
- No DSH installation is required for the automated test suite; it uses a simulated Host runtime and temporary data directories.

```sh
git clone https://github.com/wsit1028/dsh-learning-loop.git
cd dsh-learning-loop
npm ci
npm run verify
```

`npm run verify` runs `npm run check` (manifest, exports, locale metadata, package patch/client identity, and syntax checks) and `npm test` (the full simulated-Host test suite). To inspect exactly what would be published:

```sh
npm pack --dry-run
```

`npm pack` writes `dsh-learning-loop-<version>.tgz`; `npm run verify` also runs automatically before `npm publish` through `prepublishOnly`.

## Guidelines

- Keep the plugin dependency-free at runtime. Use Node's built-in modules and optional DSH Host services; features that need an unavailable service should degrade on their own rather than blocking profile startup.
- Follow the existing style: two-space indentation, single quotes, no semicolons, ES modules, and `lib/` modules with factory functions.
- Add or update tests in `tests/learning-loop.test.mjs` for behavior changes. Use temporary directories and a fresh environment; never point tests at a live DSH profile or real user data.
- Update both `README.md` and `README.zh.md` when user-facing behavior, configuration, installation, privacy, or data retention changes.
- Update `CHANGELOG.md` under an `Unreleased` or upcoming version heading for notable changes.
- Do not commit `node_modules/`, `*.tgz`, generated checksums, `.dsh/` state, memory files, real skills, tokens, or other secrets.
- When changing `engines.dsh`, state the DSH version you verified against. The current declared range is `^0.4.0-rc.2` and the current manual verification is DSH 0.4.0-rc.2 on Windows Desktop.

## Pull requests

Keep pull requests focused. Describe the problem, the change, and the verification you ran (`npm run verify`, plus any manual DSH check). For UI changes, include what you exercised in the management panel and confirm that approval/settings actions still use the Host routes.

By contributing, you agree that your contributions are licensed under the MIT License in `LICENSE`.
