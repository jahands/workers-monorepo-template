import { Context } from 'effect'

import { WorkerExecutionContext } from './services'

import type { Effect } from 'effect'
import type { InvocationRunner, InvocationServices } from './invocation'

export type TailEffect<A> = (
	events: TraceItem[]
) => Effect.Effect<void, unknown, A | InvocationServices | WorkerExecutionContext>

export const tailHandler =
	<A>(run: InvocationRunner<A>, handler: TailEffect<A>) =>
	(events: TraceItem[], handlerEnv: unknown, ctx: ExecutionContext): Promise<void> =>
		run(
			{
				handler: 'tail',
				env: handlerEnv,
				waitUntil: (promise) => ctx.waitUntil(promise),
				span: {
					name: 'tail',
					kind: 'consumer',
					attributes: { 'tail.events.count': events.length },
				},
				context: Context.make(WorkerExecutionContext, ctx),
			},
			// @effect-diagnostics-next-line anyUnknownInErrorContext:off
			handler(events)
		)
