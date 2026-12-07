# Core Technologies and Dependencies

## Frontend

- **React + TypeScript**: Strict mode enabled for type safety
- **Mantine UI v9**: Component library (`@mantine/core`, `@mantine/hooks`, `@mantine/form`, `@mantine/carousel`, `@mantine/code-highlight`, `@mantine/notifications`)
- **Vite**: Build tool with React plugin and HMR
- **AI SDK**: `@ai-sdk/openai-compatible` for unified AI interface

## AI & Search

- **`@wllama/wllama`**: Client-side AI inference (WebGPU-accelerated or CPU via WebAssembly)
- **`ai` package**: AI integration layer
- **SearXNG**: Privacy-focused metasearch engine

## Data & State

- **`dexie`**: IndexedDB management for local storage
- **`create-pubsub`**: State management (avoid React Context)
- **`usePubSub`**: Component subscriptions to PubSub stores

## Development Tools

- **Vite+**: Unified toolchain (`vp` CLI) — Vite dev/build/preview, Oxlint linting, Oxfmt formatting, Vitest test running, and commit hooks
- **Vitest**: Testing framework, bundled with Vite+; test files import from `vite-plus/test`
- **TypeScript**: Strict mode enabled
- **Vite+ hooks**: Pre-commit hook runs `vp staged` (`vp check --fix` on staged JS/TS files) plus gitleaks secret scanning

## Technology Selection Criteria

Technologies are chosen based on:

- **Agent legibility**: Easy for agents to model and reason about
- **Stability**: Mature, well-documented libraries
- **Composability**: Clean APIs that work well together
- **Local-first**: Privacy-focused, minimal external dependencies
