# Workers Monorepo

- Validate from the root with `bun turbo -F <package> check test`, with one `-F` per package.
- `just lint` runs `check:lint` and `check:types` across the repo with grouped logs and `--continue`.
- Run `just fix --format` (or `bun runx fix --format`) when done making edits; formatting uses `oxfmt` (and `shfmt` for shell scripts).
- Every changed workspace package needs a changeset file of its own describing what changed in that package (conventional commit prefix, max 120 characters).
- Load `.agents/skills/effect-v4/SKILL.md` before changing code that imports `effect`.
- Load `.agents/skills/workers-metrics/SKILL.md` before adding or modifying Analytics Engine metrics.
- Run `pnpm install` without `--filter`.
- Do not start a dev server (e.g. `bun run dev`, `just dev`).
- Edit `turbo.config.ts` instead of `turbo.json`, then run `just generate-turbo-config` (or `bun turbo-config generate`).
- Worker tests run in `workerd`. HTTP, Durable Object, Workflow, Email, Scheduled, and binding integration tests go in `*.test-server.spec.ts` with `setupWorkerTestServer` from `@repo/test-helpers/test-server`. `@cloudflare/vitest-plugin` is for in-isolate unit tests and fake timers.
- Test Workflows with `introspectWorkflow` or `introspectWorkflowInstance` on the local engine, not a fake `WorkflowStep`.
- Run package tests with `bun turbo -F <package> test` or `bun runx test --` from inside the package directory.

## Layout

- `apps/` - Cloudflare Workers configured with `cloudflare.config.ts` (`@repo/cloudflare-config/cf`) and `vite.config.ts` (`@repo/cloudflare-config/vite`).
- `packages/` - Shared packages: `@repo/cloudflare-config`, `@repo/dependency-tests`, `@repo/effect-helpers`, `@repo/hono-helpers`, `@repo/metrics`, `@repo/oxlint-config`, `@repo/test-helpers`, `@repo/tools` (`runx` CLI), `@repo/typescript-config`, `@repo/workspace-dependencies`.
- `turbo/generators/` - Plop generators via `bun gen` (`bun gen list` prints available templates and `--args` usage).
- `.agents/skills/` - Task-specific instructions for Effect v4, Workers metrics, Turborepo, dependency updates, and scaffolding.
- Internal deps use `workspace:*`. TypeScript configs extend fully qualified paths (`@repo/typescript-config/workers.json`, `workers-lib.json`, `lib.json`, `bun.json`, `effect.json`, `tanstack-start.json`).
