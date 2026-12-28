# @repo/effect-helpers

## What

Effect v4 runtime wrappers (`makeWorker`, `EffectDurableObject`, `EffectWorkerEntrypoint`, `EffectWorkflow`) and typed Cloudflare binding clients (`R2Client`, `KvClient`, `EdgeCache`, `DurableObjectClient`, `DurableObjectStorageClient`, `WorkflowClient`).

## Intent

Keep Worker handlers, per-invocation services, retry schedules, and binding error classification consistent across Effect-based Workers without duplicating boilerplate.
