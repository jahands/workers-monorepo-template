# example-worker-echoback

## What

Example Hono Cloudflare Worker that echoes request metadata (method, path, headers, body) as JSON, configured with `cloudflare.config.ts`, `vite.config.ts`, `withMetrics()`, and both `@cloudflare/vitest-plugin` and `@cloudflare/test-server` integration tests.

## Intent

Serves as the reference Worker layout for the monorepo so new apps and generator templates stay aligned on config, logging, metrics, and testing conventions.

## Overriding oxlint config

Repo-wide linting uses `oxlint.config.ts` at the monorepo root. Individual apps can override it by adding an app-local `oxlint.config.ts`:

```ts
import { defineConfig, getConfig } from '@repo/oxlint-config'

const config = getConfig()

export default defineConfig({
	...config,
})
```
