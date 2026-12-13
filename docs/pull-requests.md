# Pull Request Guidelines

## PR Requirements

- Ensure `npm run lint` passes (Vite+ check, TypeScript, knip, jscpd, architectural linter, documentation validator)
- Keep PRs focused on a single feature or fix
- Include clear descriptions and screenshots for UI changes
- Write descriptive commit messages using conventional commits
- Run tests with `npm run test` and ensure coverage is maintained
- Update documentation when making API or feature changes

## Search Fallback Providers

A new built-in fallback provider in `server/fallbackSearchService.ts` has to have a keyless tier, so the fallback keeps working without any setup, and a maintainer has to verify how it behaves before it is merged. Every other search service goes through the `custom` provider, which an operator sets up with environment variables alone (see [Custom Provider](configuration.md#custom-provider)). A PR that adds a provider for a service without a keyless tier is closed with a pointer to this section. Being built in is not an endorsement: the keyless tier is the only reason a provider is there, and MiniSearch has no affiliation with the ones that are.

## AI Providers in the Docs

MiniSearch has no list of AI providers in code: the `Remote server (OpenAI-compatible API)` inference type takes any base URL, key and model, so every OpenAI-compatible service already works with no change. A request to "add provider X" therefore asks for a mention in the README or the docs. The servers the docs name (vLLM, the llama.cpp server, Ollama) are ones people run themselves; hosted services stay generic ("or a hosted provider"). A mention tied to a revenue share, an affiliate deal or a partner program is declined.

## Review Process

- Automated checks run on all PRs (Vite+ formatting/linting, TypeScript type checking, knip dead code detection, jscpd copy-paste detection, architectural linter, documentation validation, npm audit for dependency vulnerabilities, Gitleaks secret scanning)
- Human review optional but encouraged for complex changes
- Agent-to-agent review is primary mechanism
- Short-lived PRs preferred
- Test flakes addressed with follow-up runs rather than blocking
- Coverage reports available for AI analysis in `coverage/` directory

## Quality Gates

Before any change, run this command in the development container:

```bash
docker compose exec development-server npm run lint
```

This comprehensive check includes:

- **Vite+ (Oxlint/Oxfmt)**: Code linting and formatting
- **TypeScript**: Type checking with strict mode
- **knip**: Dead code detection
- **jscpd**: Copy-paste detection
- **Custom architectural linter**: Project-specific rules
- **Documentation validator**: Ensures docs stay current
- **npm audit**: Dependency vulnerability scanning (fails on high/critical)
- **Gitleaks**: Secret scanning across full git history (CI only)

## Changelog Entries

The GitHub Release body is built from `changelog.md`, not from GitHub's generated notes: the publish workflow takes every changelog line that was not there at the previous release tag, under its `## YYYY-MM-DD` heading. A change with no entry therefore ships with no mention in the Release.

The `changelog-guard` job on every PR to `main` fails when the PR changes a user-facing path and does not touch `changelog.md`. The trigger paths are:

- anything under `client/`, `server/`, or `shared/`
- `Dockerfile`, `docker-compose.yml`, `docker-compose.production.yml`, `searxng-settings.yml`

Add your entry to `changelog.md` under a `## YYYY-MM-DD` heading for today's date in UTC, most recent date first.

Two ways out:

- Add the `skip-changelog` label when the change touches a trigger path but is not notable for users - an internal refactor, a rename, a CI-only edit inside a trigger path. Add it before you open the PR: the job reads the labels from the event that started it, so a label added after a failure counts only from the next push (an empty commit does it, and the squash merge absorbs it). Re-running the failed job replays the old event, without the label.
- Renovate and Dependabot PRs pass automatically. Renovate bumps the pinned SearXNG commit in the `Dockerfile` and cannot write an entry.

Run the same check locally with `npm run changelog-guard`, passing the changed paths:

```bash
git diff --name-only origin/main...HEAD | npm run changelog-guard
```

The three-dot diff compares merge bases, so before the branch has its first commit the list is empty and the check passes without looking at anything. Use the two-dot form against the working tree (`git diff --name-only origin/main`) when running the guard mid-development, before the work is committed.

## Merge Philosophy

In high-throughput agent environments:

- Minimize blocking merge gates
- Keep PRs short-lived
- Corrections are cheap, waiting is expensive
- Address test flakes with follow-up runs rather than blocking progress indefinitely
- Automated quality gates ensure consistency without manual bottlenecks

## Commit Message Format

Use conventional commits:

- `feat:` for new features
- `fix:` for bug fixes
- `docs:` for documentation changes
- `refactor:` for code refactoring
- `test:` for test changes
- `chore:` for maintenance tasks

When a PR carries someone else's work (a split or a rework of their PR), add `Co-authored-by: <name> <email>` at the end of the commit message, with the email of their original commit (`git log -1 --format='%an <%ae>' <sha>`). Keep the trailer in the squash-merge body. When their code stays as it was, commit with `--author` set to them instead.

## Related Topics

- **Development Commands**: `docs/development-commands.md` - Available npm commands
- **Coding Conventions**: `docs/coding-conventions.md` - Code style guidelines
- **Quick Start**: `docs/quick-start.md` - Setting up the project
