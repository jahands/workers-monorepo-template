---
name: update-cloudflare-deps
description: Update Cloudflare, cf CLI, and Wrangler dependencies in this monorepo.
---

# Update Cloudflare Dependencies

Do not use plan tools.

## Update dependencies

```bash
bunx syncpack update --dependencies '{@cloudflare/**,cf,wrangler,miniflare,workerd}' --no-ansi
pnpm install
```

Do not run `syncpack list` first; `syncpack update` shows old and new versions.

If that output is unavailable, inspect only changed dependency lines:

```bash
git diff --unified=0 -- ':(glob)**/package.json' ':(exclude)turbo/generators/templates/**' | rg '^[-+].*(@cloudflare/|cf|wrangler|miniflare|workerd)'
```

Ignore `turbo/generators/templates/`; generators synchronize template dependencies when run.

## Apply coupled updates

1. Search for old tool versions (`cf` or `wrangler`) outside templates and the lockfile:

   ```bash
   rg -n '<previous-version>' . -g '!turbo/generators/templates/**' -g '!pnpm-lock.yaml'
   ```

2. Regenerate Workers runtime declarations:

   ```bash
   bun turbo build:cf-types --force
   ```

   Do not hand-edit generated declarations.

## Create changesets

Every changed workspace package needs its own changeset file in `.changeset/` (conventional commit prefix, max 120 characters). Validate with `bun runx check changesets`.

## Validate

```bash
just fix --format
git diff --check
bunx syncpack lint --dependencies '{@cloudflare/**,cf,wrangler,miniflare,workerd}' --no-ansi
bun turbo check:ci --continue
```

## Investigate validation failures

- Start with failing source files. Exclude `.cloudflare/types/` and `worker-configuration.d.ts` from broad searches.
- For dependency types, read `<affected-package>/node_modules/<dependency>/package.json` directly, then inspect the exported `*.d.ts`.

Fix all failures together, run targeted checks, then rerun the full check once:

```bash
bun turbo -F <package> -F <package> check:types check:lint
just fix --format
bun turbo check:ci --continue
```
