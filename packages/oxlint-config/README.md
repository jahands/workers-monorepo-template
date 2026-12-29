# @repo/oxlint-config

## What

Shared `oxlint` configurations (`@repo/oxlint-config`, `@repo/oxlint-config/tanstack`), workspace-specific custom lint rules (`@repo/oxlint-config/rules`), and the `go-internal` boundary plugin bridge (`@repo/oxlint-config/go-internal`).

## Intent

Enforce consistent TypeScript, React, testing, and Cloudflare Worker config invariants across the monorepo from a single shared lint config package.

## Using the TanStack preset

In a TanStack Start app, add an `oxlint.config.ts`:

```ts
import { defineConfig } from '@repo/oxlint-config'
import { getTanstackConfig } from '@repo/oxlint-config/tanstack'

export default defineConfig(getTanstackConfig())
```
