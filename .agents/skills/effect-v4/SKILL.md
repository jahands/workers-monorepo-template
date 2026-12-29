---
name: effect-v4
description: Effect v4 (effect@4.x) coding guidelines, v3-to-v4 renames, and this repo's patterns for Effect in Cloudflare Workers. Use when writing, reviewing, or migrating code that imports `effect` or `@effect/*`.
---

# Effect v4

This repo uses `effect@4.2.2`. Write stable Effect v4 rather than v3 or v4 beta/rc APIs.

## Sources of truth

1. Before writing Effect code, read `node_modules/effect/AGENTS.md` at the repo root.
2. Follow its links into `node_modules/effect/ai-docs/src/**` for runnable examples.
3. For APIs the guide does not cover, search `node_modules/effect/src`.

## Effect diagnostics

`check:types` (`run-tsc`) runs `effect-tsgo` with `@effect/language-service`. Diagnostics tagged `effect(<rule>)` configured as errors or warnings fail the check. Silence an intentional diagnostic with `// @effect-diagnostics-next-line <rule>:off` directly above the flagged line.

`packages/typescript-config/effect.json` holds the diagnostic severities, test overrides, and `allowedUnstableApis`.

## Versions

`.syncpackrc.cjs` enforces one version per dependency across the workspace. Keep `effect` (including the root devDependency) and every `@effect/*` package except `@effect/tsgo` and `@effect/language-service` on the same version.

## Imports

Use named imports from the barrels:

```ts
import { Context, Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
```

Subpath barrels are the lowercase `exports` in `node_modules/effect/package.json` (`cli`, `http`, `process`, `schema`, `testing`, etc.). Do not install `@effect/platform` (that is v3).

## Writing Effect code

- Pass `catch` to `Effect.tryPromise` (`{ try, catch: (cause) => new MyError({ cause }) }`).
- Pass the `signal` argument when a `tryPromise` can be interrupted: `try: (signal) => fetch(url, { signal })`.
- Name every `Effect.fn`: `Effect.fn('Service.method')` when a span is useful, `Effect.fnUntraced` otherwise.
- Run child processes with `effect/process` (`ChildProcess.make` + `ChildProcessSpawner`) and provide platform layers once at the entrypoint.
- Use `Redacted` for secrets (`Config.Redacted(...)`, `Redacted.value(secret)` at the call site).

## Services, layers, and errors

- Name layers `layer`, with variants `layerNoDeps`, `layerTest`, `layerConfig` (not `Live` or `Default`).
- Use deterministic service keys matching `'<package.json name>/<file path under src, no extension>/<Service>'` (omitting `/<Service>` when the filename equals the service name).
- In Workers, never share per-request awaitables (`Latch`, `Deferred`, `Semaphore`, `Queue`, `Fiber`, cached promises) across requests in module-scoped layers.
- Use `Schema.TaggedError` for domain and binding errors (`Data.TaggedError` only when a field cannot be represented in Schema).
- Choose between outcomes with `Match` (`Match.value`, `Match.valueTags`, `Match.exhaustive`) rather than `ts-pattern`, `switch`, or long `if` chains.

## Workers and `@repo/effect-helpers`

- Export Workers via `makeWorker(appLayer, { fetch, queue, scheduled, email, tail }, options)`.
- Extend `EffectDurableObject`, `EffectWorkerEntrypoint`, and `EffectWorkflow` for Durable Objects, RPC entrypoints, and Workflows.
- Use the `@repo/effect-helpers` binding clients (`R2Client`, `KvClient`, `EdgeCache`, `DurableObjectClient`, `DurableObjectStorageClient`, `WorkflowClient`) and retry transient binding errors with `Effect.retry(transientRetry)`.

## Testing

- Use `@effect/vitest` (`it.effect` with `TestClock`, `it.live` for real-time sleeps/timeouts).
- Test domain services by providing `layerNoDeps` with mocked binding tags (`Layer.succeed` / `Layer.mock`), and test routes against test implementations of domain services.
