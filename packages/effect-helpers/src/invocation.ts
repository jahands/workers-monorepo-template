import { env, withEnv } from 'cloudflare:workers'
import {
	Cause,
	ConfigProvider,
	Context,
	Effect,
	ErrorReporter,
	Exit,
	Fiber,
	Layer,
	Predicate,
	References,
	Scope,
} from 'effect'
import { ulid } from 'ulidx'

import { WorkerConfig, WorkersMetrics } from './services'

import type { LogLevel, Tracer } from 'effect'

export type InvocationHandlerKind =
	| 'fetch'
	| 'queue'
	| 'scheduled'
	| 'email'
	| 'tail'
	| 'durable_object'
	| 'worker-entrypoint'
	| 'workflows'

export interface InvocationInfoData {
	readonly invocationId: string
	readonly handler: InvocationHandlerKind
	readonly handlerName?: string
	readonly stepName?: string
}

export class Invocation extends Context.Service<Invocation, InvocationInfoData>()(
	'@repo/effect-helpers/invocation'
) {}

export interface LoggingOptions {
	readonly minimumLevel?: LogLevel.LogLevel
}

export const workersRuntime = () => {
	const layer = Layer.mergeAll(WorkerConfig.layer, WorkersMetrics.layerFromEnv(env)).pipe(
		Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
	)

	return { layer }
}

export function runWithEnv<A>(handlerEnv: unknown, run: () => Promise<A>): Promise<A> {
	// withEnv recurses on a proxy that reads the env import, such as the import itself.
	const copy = Predicate.isObject(handlerEnv)
		? ({ ...handlerEnv } satisfies Record<string, unknown>)
		: handlerEnv
	return new Promise((resolve, reject) => {
		withEnv(copy, () => run().then(resolve, reject))
	})
}

export const waitUntil = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
	const fiber = yield* Effect.forkDetach(effect.pipe(Effect.catchCause(ErrorReporter.report)))
	yield* Effect.addFinalizer(() => Effect.asVoid(Fiber.await(fiber)))
})

export interface HandlerOptions {
	readonly logging?: LoggingOptions
	readonly memoMap?: Layer.MemoMap
}

export type InvocationServices = Invocation | WorkerConfig | WorkersMetrics | Scope.Scope

export interface InvocationInfo<Extra> {
	readonly handler: InvocationHandlerKind
	readonly handlerName?: string
	readonly stepName?: string
	readonly env: unknown
	readonly waitUntil: (promise: Promise<unknown>) => void
	readonly span: {
		readonly name: string
		readonly kind: Tracer.SpanKind
		readonly attributes?: Record<string, unknown>
	}
	readonly context: Context.Context<Extra>
}

const building = new WeakSet<Layer.MemoMap>()

export function makeInvocationRunner<A, LE>(
	appLayer: Layer.Layer<A, LE, WorkerConfig>,
	options: HandlerOptions,
	runner: {
		readonly workers?: ReturnType<typeof workersRuntime>
		readonly sharedIoContext?: boolean
	} = {}
) {
	const logging = options.logging ?? {}
	const workers = runner.workers ?? workersRuntime()
	const memoMap = options.memoMap ?? Layer.makeMemoMapUnsafe()
	const runtimeLayer = (runtime: ReturnType<typeof workersRuntime>) =>
		appLayer.pipe(Layer.provideMerge(runtime.layer))
	const layer = runtimeLayer(workers)
	let cached: Context.Context<Layer.Success<typeof layer>> | undefined

	const build = Effect.gen(function* () {
		if (cached !== undefined) {
			return { context: cached, release: Effect.void }
		}

		const scope = yield* Scope.make()
		const closeOnError = Effect.onError((cause: Cause.Cause<unknown>) =>
			Scope.close(scope, Exit.failCause(cause))
		)

		if (runner.sharedIoContext === true) {
			// @effect-diagnostics-next-line anyUnknownInErrorContext:off
			const context = yield* Layer.buildWithMemoMap(layer, memoMap, scope).pipe(closeOnError)
			cached = context
			return { context, release: Effect.void }
		}

		if (building.has(memoMap)) {
			const own = workersRuntime()
			// @effect-diagnostics-next-line anyUnknownInErrorContext:off
			const context = yield* Layer.buildWithMemoMap(
				runtimeLayer(own),
				Layer.makeMemoMapUnsafe(),
				scope
			).pipe(closeOnError)
			return { context, release: Scope.close(scope, Exit.void) }
		}

		building.add(memoMap)
		// @effect-diagnostics-next-line anyUnknownInErrorContext:off
		const context = yield* Layer.buildWithMemoMap(layer, memoMap, scope).pipe(
			closeOnError,
			Effect.ensuring(Effect.sync(() => building.delete(memoMap)))
		)
		cached = context
		return { context, release: Effect.void }
	})

	return <X, E, Extra>(
		invocation: InvocationInfo<Extra>,
		effect: Effect.Effect<X, E, A | InvocationServices | Extra>
	): Promise<X> => {
		// @effect-diagnostics-next-line anyUnknownInErrorContext:off
		const program = Effect.flatMap(build, (runtime) =>
			Effect.gen(function* () {
				const scope = yield* Scope.make()
				const invocationId = ulid()
				const exit = yield* Effect.annotateCurrentSpan('invocationId', invocationId).pipe(
					Effect.andThen(effect),
					Effect.tapCause(ErrorReporter.report),
					Effect.withSpan(invocation.span.name, {
						kind: invocation.span.kind,
						attributes: invocation.span.attributes,
					}),
					Effect.provideService(Scope.Scope, scope),
					Effect.provideService(Invocation, {
						invocationId,
						handler: invocation.handler,
						handlerName: invocation.handlerName,
						stepName: invocation.stepName,
					}),
					Effect.exit
				)

				const finished = yield* Effect.forkDetach(
					Scope.close(scope, exit).pipe(Effect.ensuring(runtime.release))
				)
				const context = yield* Effect.context<never>()
				invocation.waitUntil(Effect.runPromiseWith(context)(Fiber.join(finished)))
				return exit
			}).pipe(
				Effect.provideContext(invocation.context),
				Effect.provideService(References.MinimumLogLevel, logging.minimumLevel ?? 'Info'),
				Effect.provideContext(runtime.context)
			)
		)
		// @effect-diagnostics-next-line anyUnknownInErrorContext:off
		return runWithEnv(invocation.env, () => Effect.runPromise(program)).then((exit) => {
			if (Exit.isSuccess(exit)) {
				return exit.value
			}

			throw Cause.squash(exit.cause)
		})
	}
}

export type InvocationRunner<A> = ReturnType<typeof makeInvocationRunner<A, unknown>>
