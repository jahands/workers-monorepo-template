# @repo/tools

## What

Effect v4 monorepo CLI (`runx`) and shared bin wrappers (`run-tsc`, `run-oxlint`, `run-cf-workers-types`, `run-wrangler-types`, `run-fix-deps`, `run-update-deps`, `run-changeset-new`) for building, testing, formatting, linting, validating changesets, updating dependencies, and setting up git worktrees.

## Intent

Centralize repo automation behind typed CLI commands and thin package script entrypoints so every workspace package uses the same build, typecheck, lint, and test behavior.
