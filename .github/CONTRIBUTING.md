# Contributing to MiniSearch

First off, thank you for considering contributing to MiniSearch! It's people like you that make MiniSearch such a great tool.

## Your First Contribution

Not sure where to start? [Browse issues labeled "good first issue"](https://github.com/felladrin/MiniSearch/issues?q=label%3A%22good+first+issue%22+state%3Aopen). They are curated for first-time contributors, and you are welcome to ask for help in the issue comments. Issues labeled ["help wanted"](https://github.com/felladrin/MiniSearch/issues?q=label%3A%22help+wanted%22+state%3Aopen) are open to anyone too, and usually take more work.

An issue with either label has been triaged: the problem is confirmed, and it often describes a proposed solution. You don't need to ask before you work on it. Pick it, and open a pull request with `Closes #<number>` in the description. Before you start, check that no open pull request already links to the issue.

An issue without either label may still need a decision. Ask in its comments before you work on it.

## Quick Start

- **Onboarding**: See [`../docs/quick-start.md`](../docs/quick-start.md) for setup and running the app.
- **Development workflow**: See [`../docs/pull-requests.md`](../docs/pull-requests.md) for the full PR process.
- **Architecture guide**: See [`../agents.md`](../agents.md) for codebase navigation.
- **Full docs**: Browse [`../docs/`](../docs/) for architecture, configuration, and AI integration.

## Code Quality

Before submitting a pull request, please run:

```bash
docker compose exec development-server npm run lint
```

This runs:

- Vite+ check (Oxlint linting, Oxfmt formatting)
- TypeScript (type checking)
- knip (dead code detection)
- jscpd (copy-paste detection)
- Custom architectural linter
- `doc-gardening.cjs` (documentation checks)
- `documentation-validator.cjs` (documentation validation)

### Upgrading a checkout from before the Vite+ migration

The pre-commit hook moved from Husky to Vite+ (`vp hooks`). An existing checkout keeps `core.hooksPath` pointing at the old `.husky/_` shims, which reference the removed husky package, so the hook is broken or silently inactive until you switch it once:

```bash
vp hooks enable --replace-husky
```

That command skips when the repository has more than one worktree registered, printing `core.hooksPath is already set to ".husky/_", skipping` and changing nothing (deleting the untracked `.husky/` leftover and running `vp config` skips the same way). Unset the old path first in that case:

```bash
git config --unset core.hooksPath
vp hooks enable
```

`vp hooks status` reports the result: `core.hooksPath` has to read `.vite-hooks/_ (Vite+ dispatcher)`.

## Reporting Bugs

- Use the [GitHub issue tracker](https://github.com/felladrin/MiniSearch/issues) to report bugs.
- Check if the issue has already been reported before creating a new one.
- Provide clear steps to reproduce the issue.
- Include your environment details (OS, browser, Docker version if applicable).
- Add screenshots if the issue is UI-related.

## Suggesting Features

- Use the [GitHub issue tracker](https://github.com/felladrin/MiniSearch/issues) for feature suggestions.
- Clearly describe the feature and why it would be useful.
- Consider if it fits with the project's minimalist philosophy.
- Provide examples of how you envision the feature working.

## Questions?

Don't hesitate to ask questions! We're here to help you contribute successfully.

---

Thanks again for your interest in contributing to MiniSearch! 🎉
