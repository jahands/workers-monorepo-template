import { Context } from 'effect'

import { WorkerExecutionContext } from './services'

import type { Effect } from 'effect'
import type { InvocationRunner, InvocationServices } from './invocation'

export type EmailEffect<A> = (
	message: ForwardableEmailMessage
) => Effect.Effect<void, unknown, A | InvocationServices | WorkerExecutionContext>

export const emailHandler =
	<A>(run: InvocationRunner<A>, handler: EmailEffect<A>) =>
	(message: ForwardableEmailMessage, handlerEnv: unknown, ctx: ExecutionContext): Promise<void> =>
		run(
			{
				handler: 'email',
				env: handlerEnv,
				waitUntil: (promise) => ctx.waitUntil(promise),
				span: {
					name: 'email',
					kind: 'consumer',
					attributes: { 'email.raw_size': message.rawSize },
				},
				context: Context.make(WorkerExecutionContext, ctx),
			},
			// @effect-diagnostics-next-line anyUnknownInErrorContext:off
			handler(message)
		)
