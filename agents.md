# MiniSearch Agent Guidelines

MiniSearch is a private web search with an optional AI answer: a React, TypeScript and Mantine client, server code as Vite hooks, SearXNG for results, and wllama for models in the browser. This file holds the commands and the rules; the detail lives in `docs/`.

## Commands

```bash
npm run lint                  # formatting, Oxlint, the three tsc configs, knip, jscpd, architectural and doc checks
npm run test                  # Vitest
npx vp test run <file>        # one test file
npm run dev                   # dev server with the server hooks
docker compose up             # dev server with SearXNG, in the dev container
```

- Run `npm run lint` and `npm run test` before you call a change done.
- In the dev container, prefix a command with `docker compose exec development-server`.
- On the host, first check that `node_modules` is the host's own install. Run `git` on the host, never in the container. See `docs/development-commands.md#docker`.
- A nonzero `npm run lint` names no stage: read which one printed the error. A bare `tsc` is not a full typecheck (`docs/development-commands.md#typecheck`).
- Before you read a dependency's source in `node_modules`, compare its version with `package-lock.json`.
- Ignore the `AGENTS.md` files inside `node_modules`: they are the dependencies' own guides.

## Rules

- Keep client code in `client/`, server code in `server/`, and code for both in `shared/`.
- Share state through the PubSub channels in `client/modules/pubSub.ts`, not React Context.
- Never run WebAssembly on the page's main thread in `client/`: Safari on iOS then cannot load the browser model. Use `crypto.subtle` or a worker, like `client/modules/argon2.ts`.
- Add a `changelog.md` entry for a change under `client/`, `server/` or `shared/` (`docs/pull-requests.md#changelog-entries`).
- Verify behavior in the code before you describe it.
- Update the doc that covers what you changed, and record in `docs/` what you learn.

## Where to Look

| Need                                        | Doc                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------- |
| Run it the first time                       | `docs/quick-start.md`                                                |
| Architecture and data flow                  | `docs/overview.md`                                                   |
| Find a file, or where to start a task       | `docs/project-structure.md`                                          |
| Commands, Docker, benchmark, iPhone testing | `docs/development-commands.md`                                       |
| Code style and tests                        | `docs/coding-conventions.md`                                         |
| Open a pull request                         | `docs/pull-requests.md`                                              |
| Environment variables, settings, SearXNG    | `docs/configuration.md`                                              |
| HTTP endpoints                              | `docs/api.md`                                                        |
| AI backends, models, Safari on iOS          | `docs/ai-integration.md`                                             |
| UI components and PubSub                    | `docs/ui-components.md`                                              |
| History and conversation memory             | `docs/search-history.md`, `docs/conversation-memory.md`              |
| Reranking and page reading                  | `docs/reranking.md`, `docs/page-content.md`                          |
| Access control and privacy                  | `docs/security.md`                                                   |
| Model evaluations                           | `docs/wllama-model-evaluation.md`, `docs/speech-model-evaluation.md` |
| Failure cases to test                       | `docs/failure-injection.md`                                          |
| Terms, stack, design                        | `docs/glossary.md`, `docs/core-technologies.md`, `docs/design.md`    |
