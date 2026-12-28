import { DurableObject } from 'cloudflare:workers'
import { Context, Layer } from 'effect'

import { makeInvocationRunner } from './invocation'
import { DurableObjectContext, WorkerEnv } from './services'

import type { Effect } from 'effect'
import type { HandlerOptions, InvocationServices } from './invocation'
import type { WorkerConfig } from './services'

export function EffectDurableObject<A, LE>(
	appLayer: Layer.Layer<A, LE, WorkerConfig | DurableObjectContext | WorkerEnv>,
	options: HandlerOptions = {}
) {
	type Services = A | InvocationServices | DurableObjectContext | WorkerEnv

	return class EffectDurableObjectBase extends DurableObject<Cloudflare.Env> {
		readonly #run: ReturnType<typeof makeInvocationRunner<A, LE>>

		constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
			super(ctx, env)
			this.#run = makeInvocationRunner(
				appLayer.pipe(
					Layer.provide(
						Layer.mergeAll(Layer.succeed(DurableObjectContext, ctx), Layer.succeed(WorkerEnv, env))
					)
				),
				options,
				{ sharedIoContext: true }
			)
		}

		protected invoke<X, E>(method: string, effect: Effect.Effect<X, E, Services>): Promise<X> {
			return this.#run(
				{
					handler: 'durable_object',
					handlerName: method,
					env: this.env,
					waitUntil: (promise) => this.ctx.waitUntil(promise),
					span: { name: `${this.constructor.name}.${method}`, kind: 'server' },
					context: Context.make(DurableObjectContext, this.ctx).pipe(
						Context.add(WorkerEnv, this.env)
					),
				},
				effect
			)
		}
	}
}
