import { WorkerEntrypoint } from 'cloudflare:workers'
import { Context } from 'effect'

import { makeInvocationRunner } from './invocation'
import { WorkerEnv, WorkerExecutionContext } from './services'

import type { Effect, Layer } from 'effect'
import type { HandlerOptions, InvocationServices } from './invocation'
import type { WorkerConfig } from './services'

export function EffectWorkerEntrypoint<A, LE>(
	className: string,
	appLayer: Layer.Layer<A, LE, WorkerConfig>,
	options: HandlerOptions = {}
) {
	const run = makeInvocationRunner(appLayer, options)

	return class EffectWorkerEntrypointBase extends WorkerEntrypoint<Cloudflare.Env> {
		protected invoke<X, E>(
			method: string,
			effect: Effect.Effect<X, E, A | InvocationServices | WorkerExecutionContext | WorkerEnv>
		): Promise<X> {
			const name = `${className}.${method}`
			return run(
				{
					handler: 'worker-entrypoint',
					handlerName: method,
					env: this.env,
					waitUntil: (promise) => this.ctx.waitUntil(promise),
					span: { name, kind: 'server' },
					context: Context.make(WorkerExecutionContext, this.ctx).pipe(
						Context.add(WorkerEnv, this.env)
					),
				},
				effect
			)
		}
	}
}
