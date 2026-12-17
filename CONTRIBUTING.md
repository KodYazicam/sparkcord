# Contributing to sparkcord

Thanks for helping. This is a small framework, so a focused change with a test
is worth more than a large one.

## Requirements

| Tool | Version |
| --- | --- |
| Node for the **library** | 20+ |
| Node for the **test toolchain** | 22.12+ (Vitest 5) |
| Node for the **starter template** | 22.6+ (`--experimental-strip-types`) |

CI runs the suite on Node 22 and 24. The library itself must keep working on
Node 20 with compiled `.js` command files.

## Setup

```bash
git clone https://github.com/KodYazicam/sparkcord.git
cd sparkcord
npm ci
npm test        # typecheck + vitest + coverage
npm run build
```

`npm test` already runs `tsc`; you do not need a separate typecheck command.
There is no linter configured, so match the surrounding style.

## Repository layout

| Path | What lives there |
| --- | --- |
| `src/client.ts` | `SparkBot`, `createSparkBot`, interaction/message routing |
| `src/handlers/registry.ts` | command name and alias registry |
| `src/loaders/files.ts` | recursive command/event/component/plugin module loading |
| `src/plugins.ts` | plugin registry and lifecycle hooks |
| `src/utils/` | cooldowns, permissions, slash payloads, interaction router |
| `src/validate.ts` | static command validation used by the CLI |
| `src/cli.ts` | `init`, `validate`, `--help`, `--version` |
| `templates/basic/` | the starter copied by `sparkcord init` |
| `tests/` | Vitest suites; no gateway, no token |
| `docs/API.md` | the export-by-export reference |

## Ground rules

- Tests must not open a Discord gateway or read `DISCORD_TOKEN`.
- `discord.js` stays a required **peer** dependency. The library must not import
  it at runtime; only types and tests may.
- Denied commands should reply unless `denyReplies: false`.
- `init` must not overwrite existing files; `--force` only bypasses the
  refusal on an existing `package.json`.
- Command modules are trusted code: never add a path that makes the loader
  import something outside `commandsDir`.
- Keep the Apache-2.0 license notice intact, and never commit `.env` files,
  tokens, or personal data.

## Tests

- Add a regression test that fails before the fix and passes after it.
- Bug fixes: cover the edge case, not only the happy path.
- Prefer a new test file over growing an unrelated one.
- Coverage gates live in `vitest.config.ts`; `npm test` fails under them.

Before opening a PR:

```bash
npm test
npm run build
npm pack --dry-run   # the tarball must still ship dist/ and templates/
```

For CLI or packaging changes, also run the built entry point:

```bash
node dist/cli.js --help
node dist/cli.js validate examples/basic-bot/commands
```

## Documentation

- `README.md` is canonical. `README.tr.md` and `README.de.md` are translations
  and may lag, but their code snippets must stay identical to the English ones
  (`tests/docs-i18n.test.ts` enforces this).
- New public exports need a section in [`docs/API.md`](docs/API.md);
  `tests/api-docs.test.ts` fails when one is missing or stale.
- Add user-visible changes to the `Unreleased` section of `CHANGELOG.md`.
- Tick or add `ROADMAP.md` items only when the work is actually done.

## Commits and pull requests

History uses conventional-ish prefixes: `fix(scope): ...`, `feat(scope): ...`,
`test: ...`, `docs: ...`, `chore(deps): ...`. Keep one logical change per commit
when you can.

1. Branch from `main` (for example `fix/42-registry-alias`).
2. Open a PR with the template: what changed, why, how to test, and results.
3. Do not bump the version, publish to npm, merge to `main`, close issues, or
   force-push without the maintainer's approval.

Draft PRs are welcome for work in progress.

## Releasing (maintainers)

The package publishes to npm as `sparkcord` through the tag-triggered Release
workflow (`.github/workflows/release.yml`):

1. Move the `Unreleased` entries of `CHANGELOG.md` into a new version section
   and bump the version everywhere:
   `npm version <patch|minor|major> --no-git-tag-version`.
2. `npm test && npm run build`.
3. Commit as `chore(release): vX.Y.Z` and merge it to `main`.
4. Tag the merge commit and push the tag:
   `git tag vX.Y.Z && git push origin vX.Y.Z`.
5. The workflow checks that the tag matches `package.json`, runs the suite and
   publishes with provenance.

The first publish needs an `NPM_TOKEN` repository secret (an npm token with
publish rights). After the package exists, configure npm trusted publishing
for this repository and workflow, and the OIDC token replaces the secret.
Without either, the workflow skips the publish with a warning instead of
failing the tag.
