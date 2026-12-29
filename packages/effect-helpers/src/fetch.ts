import {
	Cause,
	Context,
	Duration,
	Effect,
	ErrorReporter,
	Exit,
	Layer,
	Option,
	Predicate,
	References,
} from 'effect'
import {
	FindMyWay,
	HttpBody,
	HttpEffect,
	HttpRouter,
	HttpServerError,
	HttpServerRequest,
	HttpServerRespondable,
	HttpServerResponse,
} from 'effect/http'
import { ulid } from 'ulidx'

import { RequestMetric } from '@repo/metrics/metrics'

import { Invocation, runWithEnv } from './invocation'
import { WorkerExecutionContext, WorkerRequest, WorkersMetrics } from './services'

import type { HandlerOptions, LoggingOptions, workersRuntime } from './invocation'
import type { WorkerConfig } from './services'

function ownRawResponse(
	res: HttpServerResponse.HttpServerResponse
): HttpServerResponse.HttpServerResponse {
	if (res.body._tag !== 'Raw' || !(res.body.body instanceof Response)) {
		return res
	}

	const inner = res.body.body
	// A Response init keeps its status, headers, webSocket, cf, and body encoding.
	const copy = new Response(inner.body, inner)
	const owned = HttpServerResponse.setBody(res, HttpBody.raw(copy))
	return HttpServerResponse.omitsBody(res)
		? owned
		: HttpServerResponse.setStatus(owned, inner.status, inner.statusText)
}

class RoutePatterns extends Context.Service<RoutePatterns, FindMyWay.Router<string>>()(
	'@repo/effect-helpers/fetch/RoutePatterns'
) {}

function recordRoutes(
	router: HttpRouter.HttpRouter,
	patterns: FindMyWay.Router<string>,
	fullPath: (path: string) => string
): HttpRouter.HttpRouter {
	const record = (method: string, path: string) =>
		Effect.sync(() => {
			const full = fullPath(path)
			const registered = full.endsWith('/*') ? [full, full.slice(0, -2)] : [full]
			for (const each of registered) {
				if (method === '*') {
					patterns.all(each as FindMyWay.PathInput, full)
				} else {
					patterns.on(method, each as FindMyWay.PathInput, full)
				}
			}
		})

	return HttpRouter.HttpRouter.of({
		...router,
		prefixed: (prefix) =>
			recordRoutes(router.prefixed(prefix), patterns, (path) =>
				fullPath(HttpRouter.prefixPath(path, prefix))
			),
		add: (method, path, handler, options) =>
			Effect.tap(router.add(method, path, handler, options), () => record(method, path)),
		addAll: (routes) =>
			Effect.tap(router.addAll(routes), () =>
				Effect.forEach(routes, (route) => record(route.method, route.path), {
					concurrency: 1,
					discard: true,
				})
			),
	})
}

const tagRoute = HttpRouter.middleware(
	Effect.fnUntraced(function* <E, R>(
		app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
	) {
		const { route } = yield* HttpRouter.RouteContext
		const request = yield* HttpServerRequest.HttpServerRequest
		return yield* Effect.withSpan(
			Effect.map(app, ownRawResponse),
			`${request.method} ${route.path}`,
			{ attributes: { 'http.route': route.path }, captureStackTrace: false }
		)
	})
)

const unhandledCause = (exit: Exit.Exit<unknown, unknown>): Option.Option<Cause.Cause<unknown>> =>
	Exit.isFailure(exit)
		? Option.filter(HttpServerError.causeResponseStripped(exit.cause)[1], (cause) =>
				cause.reasons.some(
					(reason) =>
						(Cause.isFailReason(reason) && !HttpServerRespondable.isRespondable(reason.error)) ||
						(Cause.isDieReason(reason) && !HttpServerRespondable.isRespondable(reason.defect))
				)
			)
		: Option.none()

class FetchOutcome extends Context.Service<
	FetchOutcome,
	{
		unhandled: Option.Option<Cause.Cause<unknown>>
		readonly recorded: PromiseWithResolvers<void>
		sent: Option.Option<HttpServerResponse.HttpServerResponse>
	}
>()('@repo/effect-helpers/fetch/FetchOutcome') {}

const recordResponse = <E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
	Effect.gen(function* () {
		const outcome = yield* FetchOutcome
		return yield* Effect.onExit(app, () =>
			HttpEffect.appendPreResponseHandler((_request, response) =>
				Effect.sync(() => {
					const sent = ownRawResponse(response)
					outcome.sent = Option.some(sent)
					return sent
				})
			)
		)
	})

const routerLayer = (options: FetchOptions) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const router = yield* HttpRouter.make.pipe(
				Effect.provideService(HttpRouter.RouterConfig, options.routerConfig ?? {})
			)
			yield* router.addGlobalMiddleware(recordResponse)
			if (options.middleware) {
				yield* router.addGlobalMiddleware(options.middleware)
			}

			const patterns = FindMyWay.make<string>(options.routerConfig)
			return Context.make(
				HttpRouter.HttpRouter,
				recordRoutes(router, patterns, (path) => path)
			).pipe(Context.add(RoutePatterns, patterns))
		})
	)

const workersRequest = (_options: LoggingOptions) =>
	Effect.fnUntraced(function* <E, R>(
		app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
	) {
		const ctx = yield* WorkerExecutionContext
		const outcome = yield* FetchOutcome
		const request = yield* HttpServerRequest.HttpServerRequest
		const { invocationId } = yield* Invocation
		const path = new URL(request.originalUrl).pathname
		const requestContext = yield* Effect.context<never>()

		// The request scope closes after the response is sent; its finalizers await background fibers.
		const scopeClosed = Promise.withResolvers<void>()
		ctx.waitUntil(scopeClosed.promise)
		yield* Effect.addFinalizer((scopeExit) => {
			const streamed = Option.exists(
				outcome.sent,
				(sent) =>
					sent.body._tag === 'Stream' &&
					!HttpServerResponse.omitsBody(sent, request.method === 'HEAD')
			)
			const streamFailure =
				streamed && Exit.isFailure(scopeExit) && !Cause.hasInterruptsOnly(scopeExit.cause)
					? Option.some(scopeExit.cause)
					: Option.none()

			return Effect.gen(function* () {
				if (Option.isSome(streamFailure)) {
					yield* ErrorReporter.report(streamFailure.value).pipe(
						Effect.andThen(
							Effect.logError(
								`HTTP ${request.method} ${path} response body failed`,
								streamFailure.value
							)
						),
						Effect.provideContext(requestContext)
					)
				}
			}).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						outcome.recorded.resolve()
						scopeClosed.resolve()
					})
				)
			)
		})

		yield* Effect.annotateCurrentSpan('invocationId', invocationId)

		const patterns = yield* RoutePatterns
		const matched =
			patterns.find(request.method, request.url) ??
			(request.method === 'HEAD' ? patterns.find('GET', request.url) : undefined)
		const route = matched?.handler ?? '*'

		const metrics = yield* WorkersMetrics
		const [duration, exit] = yield* app.pipe(Effect.exit, Effect.timed)
		const sent = Option.getOrElse(outcome.sent, () => HttpServerError.exitResponse(exit))
		outcome.unhandled = unhandledCause(exit)
		outcome.recorded.resolve()

		yield* metrics.write(
			new RequestMetric({
				route,
				path,
				method: request.method,
				status: sent.status,
				durationMs: Math.round(Duration.toMillis(duration)),
			})
		)

		if (Exit.isSuccess(exit)) {
			return sent
		}

		const reportsAgain = exit.cause.reasons.some(
			(reason) =>
				(Cause.isFailReason(reason) && !Predicate.isObjectOrArray(reason.error)) ||
				(Cause.isDieReason(reason) && !Predicate.isObjectOrArray(reason.defect))
		)
		if (reportsAgain || HttpServerError.exitResponse(exit).status === sent.status) {
			return yield* exit
		}

		return yield* Effect.failCause(
			Cause.combine(
				Cause.fromReasons(
					exit.cause.reasons.filter(
						(reason) =>
							!(Cause.isDieReason(reason) && HttpServerResponse.isHttpServerResponse(reason.defect))
					)
				),
				Cause.die(sent)
			)
		)
	})

export const defaultCors = HttpRouter.cors({
	allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
	allowedHeaders: ['Content-Type', 'Authorization'],
})

const jsonError = (status: number, message: string) =>
	HttpServerResponse.jsonUnsafe({ success: false, error: { message } }, { status })

export const jsonErrors = HttpRouter.middleware(
	(app) =>
		Effect.catchCause(app, (cause) => {
			const errors = cause.reasons.flatMap((reason) => {
				if (Cause.isFailReason(reason)) {
					return [reason.error]
				}
				return Cause.isDieReason(reason) ? [reason.defect] : []
			})

			if (
				errors.some(
					(e) => e instanceof HttpServerError.HttpServerError && e.reason._tag === 'RouteNotFound'
				)
			) {
				return Effect.succeed(jsonError(404, 'not found'))
			}

			if (
				errors.length === 0 ||
				errors.some(
					(e) =>
						HttpServerRespondable.isRespondable(e) || HttpServerResponse.isHttpServerResponse(e)
				)
			) {
				return Effect.failCause(cause)
			}

			return Effect.failCause(
				Cause.combine(cause, Cause.die(jsonError(500, 'internal server error')))
			)
		}),
	{ global: true }
)

type RequestServices =
	| WorkerExecutionContext
	| WorkerRequest
	| Invocation
	| WorkerConfig
	| WorkersMetrics

export interface FetchOptions extends HandlerOptions {
	readonly routerConfig?: Partial<FindMyWay.RouterConfig>
	readonly middleware?: <ME, MR>(
		app: Effect.Effect<HttpServerResponse.HttpServerResponse, ME, MR>
	) => Effect.Effect<
		HttpServerResponse.HttpServerResponse,
		unknown,
		MR | RequestServices | HttpServerRequest.HttpServerRequest
	>
}

export type FetchApp<A, E, Shared = never> = Layer.Layer<
	A,
	E,
	| Shared
	| HttpRouter.HttpRouter
	| WorkerConfig
	| HttpRouter.Request<'Requires', RequestServices | A | Shared>
	| HttpRouter.Request<'GlobalRequires', RequestServices | A | Shared>
	| HttpRouter.Request<'Error', unknown>
	| HttpRouter.Request<'GlobalError', unknown>
>

export function fetchHandler<A, E>(
	appLayer: FetchApp<A, E>,
	options: FetchOptions,
	workers: ReturnType<typeof workersRuntime>
): (
	request: Request<unknown, IncomingRequestCfProperties>,
	env: unknown,
	ctx: ExecutionContext
) => Promise<Response> {
	const logging = options.logging ?? {}
	const { handler } = HttpRouter.toWebHandler(
		// toWebHandler provides its own router to this layer, and routerLayer replaces it.
		appLayer.pipe(
			Layer.provide(tagRoute.layer),
			Layer.provideMerge(routerLayer(options)),
			Layer.provideMerge(workers.layer)
		),
		{ middleware: workersRequest(logging), memoMap: options.memoMap }
	)

	return (request, handlerEnv, ctx) =>
		runWithEnv(handlerEnv, async () => {
			const outcome: FetchOutcome['Service'] = {
				unhandled: Option.none(),
				recorded: Promise.withResolvers(),
				sent: Option.none(),
			}
			let passThrough = false
			const requestCtx = new Proxy(ctx, {
				get(target, property) {
					if (property === 'passThroughOnException') {
						return () => {
							passThrough = true
							target.passThroughOnException()
						}
					}
					const value: unknown = Reflect.get(target, property)
					return typeof value === 'function' ? value.bind(target) : value
				},
			})

			const response = await handler(
				request,
				Context.make(WorkerExecutionContext, requestCtx).pipe(
					Context.add(WorkerRequest, request),
					Context.add(Invocation, { invocationId: ulid(), handler: 'fetch' }),
					Context.add(FetchOutcome, outcome),
					Context.add(References.MinimumLogLevel, logging.minimumLevel ?? 'Info')
				)
			)
			if (!passThrough) {
				return response
			}

			await outcome.recorded.promise
			if (Option.isSome(outcome.unhandled)) {
				throw Cause.squash(outcome.unhandled.value)
			}

			return response
		})
}
