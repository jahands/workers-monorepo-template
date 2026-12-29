# Workers Monorepo Template

A Turborepo + pnpm monorepo template for building, testing, and deploying Cloudflare Workers.

## Why a Monorepo?

- **Consistent dependency management** - `pnpm` workspaces (v12) and `syncpack` (`.syncpackrc.cjs`) keep versions pinned and synchronized across apps and packages.
- **Shared libraries and configs** - Share runtime helpers (`@repo/hono-helpers`, `@repo/effect-helpers`, `@repo/metrics`), Cloudflare/Vite defaults (`@repo/cloudflare-config`), testing utilities (`@repo/test-helpers`), linting rules (`@repo/oxlint-config`), and `tsconfig` presets (`@repo/typescript-config`).
- **Fast local tooling** - `oxfmt` for formatting, `oxlint` + `oxlint-tsgolint` for type-aware linting, `effect-tsgo` (`@typescript/native-preview`) for typechecking, `hk` for git hooks, `runx` (Effect v4 CLI) for repo automation, and `cf` + Vite 8 for building and deploying Workers.
- **Real runtime tests** - Integration tests run built Workers in `workerd` via `@cloudflare/test-server` (`*.test-server.spec.ts`), alongside in-isolate Vitest tests via `@cloudflare/vitest-plugin`.
- **CI/CD and versioning** - GitHub Actions workflows validate PR branches and deploy on `main`, with Changesets generating changelogs and version bumps.

## Quick Start

```bash
npm create workers-monorepo@latest
```

## Prerequisites

- Node.js 24+
- pnpm 12+
- Bun 1.5+
- `hk` (optional, git hooks via `hk.pkl`)
- `shfmt` (optional, shell script formatting)
- `mise` (optional, manages tool versions from `.mise.toml`)

## Getting Started

**Install dependencies (and git hooks if `hk` is installed):**

```bash
just install
```

**Run development server:**

```bash
just dev
```

**Scaffold a new Worker or package:**

```bash
bun gen list
bun gen new-worker --args name=my-worker
```

**Run checks and tests:**

```bash
bun turbo check:ci
```

**Deploy all Workers:**

```bash
just deploy
```

Note: This also deploys `apps/example-worker-echoback`. Remove its `deploy` script in `apps/example-worker-echoback/package.json` if you do not want to deploy the example Worker.

## Repository Structure

- `apps/` - Deployable Cloudflare Workers.
  - `example-worker-echoback` - Example Hono Worker using `cf`, `cloudflare.config.ts`, `vite.config.ts`, `withMetrics()`, and both `vitest-plugin` and `test-server` tests.
- `packages/` - Shared libraries, utilities, and configurations:
  - `@repo/cloudflare-config` - `defineWorkerConfig`, `productionSecret`, compatibility defaults, and Vite `dependencySourceMaps` plugin.
  - `@repo/dependency-tests` - Runtime compatibility tests for Cloudflare Workers and key libraries.
  - `@repo/effect-helpers` - Effect v4 runtime wrappers and typed Cloudflare binding clients (R2, KV, Cache, Durable Objects, Workflows, Analytics Engine).
  - `@repo/hono-helpers` - Hono middleware (`withMetrics`, `withCache`, `withDefaultCors`, `withNotFound`, `withOnError`) and logging/error helpers.
  - `@repo/metrics` - Typed Cloudflare Workers Analytics Engine metrics (`AEMetric`, `AEWriter`, `RequestMetric`, `ErrorMetric`).
  - `@repo/oxlint-config` - Shared `oxlint` config, custom workspace rules, and TanStack React preset.
  - `@repo/test-helpers` - `setupWorkerTestServer`, outbound HTTP mocking (`@msw/cloudflare`), WebSocket helpers, custom Vitest matchers, and snapshot serializers.
  - `@repo/tools` - Effect v4 `runx` CLI and bin wrappers (`run-tsc`, `run-oxlint`, `run-cf-workers-types`, `runx test`, etc.).
  - `@repo/typescript-config` - Shared `tsconfig` presets (`base`, `lib`, `bun`, `effect`, `workers`, `workers-lib`, `tanstack-start`).
  - `@repo/workspace-dependencies` - Root-only dependencies isolated from workspace packages.
- `turbo/generators/` - Plop generators (`bun gen list`):
  - `new-worker` - Hono fetch Worker (`cf`, `cloudflare.config.ts`, `vite.config.ts`, `withMetrics()`, `*.test-server.spec.ts`).
  - `new-worker-minimal` - Minimal fetch Worker without Hono.
  - `workflows-worker` - Hono + Cloudflare Workflows Worker with `introspectWorkflowInstance` test.
  - `tanstack-worker` - TanStack Start + Tailwind Cloudflare Worker.
  - `tanstack-hono-worker` - TanStack Start Cloudflare Worker mounted behind Hono.
  - `new-package` - Shared TypeScript package.
- `.agents/skills/` - Skills for AI coding agents (`effect-v4`, `workers-metrics`, `turbo-generators`, `turborepo`, `update-deps`, `update-cloudflare-deps`, `get-workspace-workers`).
- `Justfile` - Command shortcuts (`just --list`).
- `hk.pkl` - Git hooks for formatting and changeset validation (`hk check --all`).
- `oxfmt.config.ts` / `oxlint.config.ts` - Root formatter and linter configs.
- `turbo.config.ts` - Source of truth for `turbo.json` (run `just generate-turbo-config` after editing).
- `.syncpackrc.cjs` - Dependency version synchronization rules.

## Available Commands

Run `just --list` for all shortcuts. Common commands:

- `just install` - Install dependencies and `hk` git hooks.
- `just setup-worktree` - Clone `node_modules` from a matching sibling git worktree.
- `just dev` - Start development server (`bun runx dev`).
- `just build` - Build packages and Workers (`bun turbo build`).
- `just test` - Run tests (`bun turbo test`).
- `just check` - Run repo checks (`bun runx check`).
- `just lint` - Run `check:lint` and `check:types` across the repo with grouped logs.
- `just fix` - Auto-fix formatting, deps, and lint issues (`bun runx fix`).
- `just deploy` - Deploy Workers (`bun turbo deploy`).
- `just cs` - Create a new changeset.
- `bun gen list` - List generators and `--args` usage.
- `just update deps` / `just update pnpm` / `just update turbo` - Update dependencies or tooling.
- `just generate-turbo-config` - Regenerate `turbo.json` from `turbo.config.ts`.

## GitHub Actions

- **`.github/workflows/branches.yml`** - Runs `bun turbo --log-order=grouped check:ci` on non-`main` branches.
- **`.github/workflows/release.yml`** - Runs `bun turbo --log-order=grouped check:ci`, deploys Workers (`bun turbo deploy`), and runs Changesets to open/update the release PR on `main`. Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.
