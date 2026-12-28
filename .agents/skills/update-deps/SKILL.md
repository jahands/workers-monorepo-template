---
name: update-deps
description: Update any npm dependencies in this monorepo, by name, scope, or glob (or everything).
---

# Update Dependencies

Do not use plan tools.

## Choose the selection

Build a syncpack `--dependencies` glob from the request. Examples:

- one package: `'hono'`
- a scope: `'@tanstack/**'`
- a set: `'{vite,vitest,@vitest/**}'`
- everything: omit `--dependencies`

For Cloudflare dependencies (`@cloudflare/**`, `cf`, `wrangler`, `miniflare`, `workerd`), prefer the `update-cloudflare-deps` skill; it covers regenerating Workers types and coupled checks.

## Update dependencies

```bash
bunx syncpack update --dependencies '<selection>' --no-ansi
pnpm install
```

Do not run `syncpack list` first; `syncpack update` shows old and new versions. Note the old versions for the search below.

If that output is unavailable, inspect only changed dependency lines:

```bash
git diff --unified=0 -- ':(glob)**/package.json' ':(exclude)turbo/generators/templates/**' | rg '^[-+]\s+"'
```

Ignore `turbo/generators/templates/`; generators synchronize template dependencies when run.

Dependencies skipped by syncpack are pinned on purpose in `.syncpackrc.cjs`. Leave them alone unless asked to move one.

## Apply coupled updates

For CLI tools (packages exposing a `bin` that appear in scripts or `.github/workflows/`), search for the previous version and update matches:

```bash
rg -n '<previous-version>' . -g '!turbo/generators/templates/**' -g '!pnpm-lock.yaml'
```

Skip this for libraries whose versions are not referenced outside `package.json`.

## Create changesets

Every changed workspace package needs its own changeset file in `.changeset/` (conventional commit prefix, max 120 characters). Validate coverage with `bun runx check changesets`.

## Validate

```bash
just fix --format
git diff --check
bunx syncpack lint --dependencies '<selection>' --no-ansi
bun turbo check:ci --continue
```

Omit `--dependencies` from `syncpack lint` when everything was updated.

## Investigate validation failures

- Start with failing source files. Exclude generated `.cloudflare/types/` and `worker-configuration.d.ts` from broad searches.
- For dependency types, read `<affected-package>/node_modules/<dependency>/package.json` directly, then inspect the exported `*.d.ts`.

Fix all failures together, run targeted checks, then rerun the full check once:

```bash
bun turbo -F <package> -F <package> check:types check:lint
just fix --format
bun turbo check:ci --continue
```
