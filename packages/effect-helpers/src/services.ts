import { Config, Context, Effect, Layer } from 'effect'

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
