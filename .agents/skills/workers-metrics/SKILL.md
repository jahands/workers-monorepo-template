---
name: workers-metrics
description: Add or change Analytics Engine metrics in Workers with this repo's AEMetric classes, `IndexId`, and `*.metrics.ts` files. Use before adding or modifying metrics.
---

Every Worker configured via `@repo/cloudflare-config` receives the `WORKERS_METRICS` Analytics Engine dataset binding by default.

To create a new metric:

1. Add a unique index ID to `IndexId` in `packages/metrics/src/metrics.pkg.ts`.
2. Create a metrics file in your Worker if it does not exist: `src/<worker-name>.metrics.ts`.
3. Define a class extending `AEMetric`:

```ts
import { AEMetric } from '@repo/metrics'

export class JobRunMetric extends AEMetric {
	index = 'job_run' as const

	constructor(
		private readonly opts: {
			outcome: 'queued' | 'succeeded' | 'failed'
			durationMs?: number
			error?: string
		}
	) {
		super()
	}

	toMetric() {
		return {
			index: this.index,
			blobs: {
				blob1: this.opts.outcome,
				blob2: this.opts.error,
			},
			doubles: {
				double1: this.opts.durationMs,
			},
		}
	}
}
```

4. Record the metric where relevant:

```ts
// Hono apps using withMetrics() from @repo/hono-helpers have the writer on c.var.
c.var.metrics?.writeMetric(new JobRunMetric({ outcome: 'succeeded', durationMs }))

// Durable Objects, queues, and other handlers: new AEWriter(env) from '@repo/metrics'.
// Effect Workers: const metrics = yield* WorkersMetrics; yield* metrics.write(new JobRunMetric(...))
```
