# @repo/workspace-dependencies

## What

Isolated dependency bundle (`yaml`, `zod`, `zx`) built for root-level scripts and configs such as `turbo.config.ts`.

## Intent

Keep root tooling dependencies out of the root `package.json` so workspace apps and packages cannot accidentally import them without declaring them explicitly.
