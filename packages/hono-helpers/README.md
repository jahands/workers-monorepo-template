# @repo/hono-helpers

## What

Shared Hono middleware (`withMetrics`, `withCache`, `withDefaultCors`, `withNotFound`, `withOnError`), typed app/env interfaces (`HonoApp`, `SharedHonoEnv`, `SharedHonoVariables`, `WorkersEnvironment`, `isDeployedEnvironment`), and error/logging/URL helpers.

## Intent

Keep HTTP error handling, structured logging, Analytics Engine request metrics, and environment typing consistent across Hono Workers without duplicating middleware in every app.
