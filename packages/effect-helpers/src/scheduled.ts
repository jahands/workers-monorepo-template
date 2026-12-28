import { Context } from 'effect'

import { WorkerExecutionContext } from './services'

import type { Effect } from 'effect'
import type { InvocationRunner, InvocationServices } from './invocation'

export type ScheduledEffect<A> = (
	controller: ScheduledController
) => Effect.Effect<void, unknown, A | InvocationServices | WorkerExecutionContext>

export const scheduledHandler =
	<A>(run: InvocationRunner<A>, handler: ScheduledEffect<A>) =>
	(controller: ScheduledController, handlerEnv: unknown, ctx: ExecutionContext): Promise<void> =>
		run(
			{
				handler: 'scheduled',
				env: handlerEnv,
				waitUntil: (promise) => ctx.waitUntil(promise),
				span: {
					name: `scheduled ${controller.cron}`,
					kind: 'internal',
					attributes: {
						'faas.trigger': 'timer',
						'faas.cron': controller.cron,
						'faas.time': new Date(controller.scheduledTime).toISOString(),
					},
				},
				context: Context.make(WorkerExecutionContext, ctx),
			},
			// @effect-diagnostics-next-line anyUnknownInErrorContext:off
			handler(controller)
		)
