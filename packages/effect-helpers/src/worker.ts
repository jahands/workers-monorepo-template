import { Layer } from 'effect'

import { emailHandler } from './email'
import { fetchHandler } from './fetch'
import { makeInvocationRunner, workersRuntime } from './invocation'
import { queueHandler } from './queue'
import { scheduledHandler } from './scheduled'
import { tailHandler } from './tail'

import type { EmailEffect } from './email'
import type { FetchApp, FetchOptions } from './fetch'
import type { QueueEffect } from './queue'
import type { ScheduledEffect } from './scheduled'
import type { WorkerConfig } from './services'
import type { TailEffect } from './tail'

interface WorkerHandlers<Env, QueueBody> {
	readonly fetch: (
		request: Request<unknown, IncomingRequestCfProperties>,
		env: Env,
		ctx: ExecutionContext
	) => Promise<Response>
	readonly queue: (batch: MessageBatch<QueueBody>, env: Env, ctx: ExecutionContext) => Promise<void>
	readonly scheduled: (
		controller: ScheduledController,
		env: Env,
		ctx: ExecutionContext
	) => Promise<void>
	readonly email: (
		message: ForwardableEmailMessage,
		env: Env,
		ctx: ExecutionContext
	) => Promise<void>
	readonly tail: (events: TraceItem[], env: Env, ctx: ExecutionContext) => Promise<void>
}

export function makeWorker<
	A,
	LE,
	FA = never,
	FE = never,
	QueueBody = unknown,
	Env = unknown,
	K extends keyof WorkerHandlers<Env, QueueBody> = never,
>(
	appLayer: Layer.Layer<A, LE, WorkerConfig>,
	handlers: {
		readonly fetch?: FetchApp<FA, FE, A>
		readonly queue?: QueueEffect<QueueBody, unknown, A>
		readonly scheduled?: ScheduledEffect<A>
		readonly email?: EmailEffect<A>
		readonly tail?: TailEffect<A>
	} & { readonly [P in K]: NonNullable<unknown> },
	options: FetchOptions = {}
): Pick<WorkerHandlers<Env, QueueBody>, K> {
	const shared = {
		...options,
		memoMap: options.memoMap ?? Layer.makeMemoMapUnsafe(),
	} satisfies FetchOptions
	const workers = workersRuntime()
	const run = makeInvocationRunner(appLayer, shared, { workers })

	const worker = {
		...(handlers.fetch && {
			fetch: fetchHandler(handlers.fetch.pipe(Layer.provideMerge(appLayer)), shared, workers),
		}),
		...(handlers.queue && { queue: queueHandler(run, handlers.queue) }),
		...(handlers.scheduled && { scheduled: scheduledHandler(run, handlers.scheduled) }),
		...(handlers.email && { email: emailHandler(run, handlers.email) }),
		...(handlers.tail && { tail: tailHandler(run, handlers.tail) }),
	} satisfies Partial<WorkerHandlers<unknown, QueueBody>>

	return worker as Pick<WorkerHandlers<Env, QueueBody>, K>
}
