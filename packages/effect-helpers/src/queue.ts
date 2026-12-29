import { Context } from 'effect'

import { WorkerExecutionContext } from './services'

import type { Effect } from 'effect'
import type { InvocationRunner, InvocationServices } from './invocation'

export type QueueEffect<Body, E, A> = (
	batch: MessageBatch<Body>
) => Effect.Effect<void, E, A | InvocationServices | WorkerExecutionContext>

export const queueHandler =
	<Body, E, A>(run: InvocationRunner<A>, handler: QueueEffect<Body, E, A>) =>
	(batch: MessageBatch<Body>, handlerEnv: unknown, ctx: ExecutionContext): Promise<void> =>
		run(
			{
				handler: 'queue',
				env: handlerEnv,
				waitUntil: (promise) => ctx.waitUntil(promise),
				span: {
					name: `process ${batch.queue}`,
					kind: 'consumer',
					attributes: {
						'messaging.destination.name': batch.queue,
						'messaging.batch.message_count': batch.messages.length,
					},
				},
				context: Context.make(WorkerExecutionContext, ctx),
			},
			handler(batch)
		)
