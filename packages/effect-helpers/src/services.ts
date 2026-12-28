import { Config, Context, Effect, Layer, Schema } from 'effect'

import { AEWriter, hasWorkersMetrics } from '@repo/metrics'

import type { AEMetric } from '@repo/metrics'

const environments = ['VITEST', 'development', 'production', 'preview'] as const

export class WorkerExecutionContext extends Context.Service<
	WorkerExecutionContext,
	ExecutionContext
>()('@repo/effect-helpers/services/WorkerExecutionContext') {}

export class WorkerEnv extends Context.Service<WorkerEnv, Cloudflare.Env>()(
	'@repo/effect-helpers/services/WorkerEnv'
) {}

export class DurableObjectContext extends Context.Service<
	DurableObjectContext,
	DurableObjectState
>()('@repo/effect-helpers/services/DurableObjectContext') {}

export class WorkerRequest extends Context.Service<
	WorkerRequest,
	Request<unknown, IncomingRequestCfProperties>
>()('@repo/effect-helpers/services/WorkerRequest') {}

export class WorkerConfig extends Context.Service<
	WorkerConfig,
	{
		readonly name: string
		readonly environment: (typeof environments)[number]
		readonly release: string
	}
>()('@repo/effect-helpers/services/WorkerConfig') {
	static readonly layer = Layer.effect(
		WorkerConfig,
		Effect.gen(function* () {
			const environment = yield* Config.Literals(environments, 'ENVIRONMENT').pipe(
				Config.withDefault('development')
			)
			const name = yield* Config.String('NAME').pipe(Config.withDefault('worker'))
			const release = yield* Config.String('RELEASE').pipe(Config.withDefault('unknown'))
			return WorkerConfig.of({ name, environment, release })
		})
	)
}

class WorkersMetricWriteError extends Schema.TaggedError<WorkersMetricWriteError>(
	'@repo/effect-helpers/WorkersMetricWriteError'
)('WorkersMetricWriteError', { index: Schema.String, cause: Schema.Defect() }) {
	override get message(): string {
		return `writing Workers metric ${this.index} failed`
	}
}

export class WorkersMetrics extends Context.Service<
	WorkersMetrics,
	{ readonly write: (metric: AEMetric) => Effect.Effect<void> }
>()('@repo/effect-helpers/services/WorkersMetrics') {
	static make(env: unknown): WorkersMetrics['Service'] {
		if (!hasWorkersMetrics(env)) {
			return WorkersMetrics.of({ write: () => Effect.void })
		}

		const writer = new AEWriter(env)
		return WorkersMetrics.of({
			write: (metric) =>
				Effect.try({
					try: () => writer.writeMetric(metric),
					catch: (cause) => new WorkersMetricWriteError({ index: metric.index, cause }),
				}).pipe(
					Effect.catch((err) =>
						Effect.logWarning('writing a Workers metric failed', { index: metric.index, err })
					)
				),
		})
	}

	static layerFromEnv(env: unknown) {
		return Layer.sync(WorkersMetrics, () => WorkersMetrics.make(env))
	}
}
