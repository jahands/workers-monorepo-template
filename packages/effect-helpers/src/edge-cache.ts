import { Cause, Context, Effect, ErrorReporter, Layer, Match, Option, Schema } from 'effect'

import { waitUntil } from './invocation'

import type { Scope } from 'effect'

const ReasonFields = {
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/EdgeCacheError/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class RateLimitError extends Schema.TaggedError<RateLimitError>(
	'@repo/effect-helpers/EdgeCacheError/RateLimitError'
)('RateLimitError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/EdgeCacheError/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/EdgeCacheError/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type EdgeCacheErrorReason =
	| InvalidRequestError
	| RateLimitError
	| NetworkError
	| UnknownError

export const EdgeCacheErrorReason = Schema.Union([
	InvalidRequestError,
	RateLimitError,
	NetworkError,
	UnknownError,
])

export class EdgeCacheError extends Schema.TaggedError<EdgeCacheError>(
	'@repo/effect-helpers/EdgeCacheError'
)('EdgeCacheError', {
	method: Schema.Literals(['open', 'match', 'put', 'delete']),
	url: Schema.String,
	reason: EdgeCacheErrorReason,
}) {
	override readonly cause = this.reason

	override get message(): string {
		return `EdgeCache ${this.method} failed for ${this.url}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

export interface CachedOptions {
	readonly key?: RequestInfo | URL
	readonly ignoreMethod?: boolean
	readonly store?: (res: Response) => Option.Option<Response>
	readonly onCacheError?: 'log' | 'fail'
}

export interface EdgeCache {
	readonly match: (
		key: RequestInfo | URL,
		options?: CacheQueryOptions
	) => Effect.Effect<Option.Option<Response>, EdgeCacheError>
	readonly put: (key: RequestInfo | URL, res: Response) => Effect.Effect<void, EdgeCacheError>
	readonly delete: (
		key: RequestInfo | URL,
		options?: CacheQueryOptions
	) => Effect.Effect<boolean, EdgeCacheError>
	readonly cached: {
		<E, R>(
			request: Request,
			origin: Effect.Effect<Response, E, R>,
			options?: CachedOptions & { readonly onCacheError?: 'log' }
		): Effect.Effect<Response, E, R | Scope.Scope>
		<E, R>(
			request: Request,
			origin: Effect.Effect<Response, E, R>,
			options: CachedOptions
		): Effect.Effect<Response, E | EdgeCacheError, R | Scope.Scope>
	}
}

// @effect-diagnostics-next-line serviceNotAsClass:off
export const EdgeCache = Context.Service<EdgeCache>('@repo/effect-helpers/EdgeCache')

const urlOf = (key: RequestInfo | URL) => (key instanceof Request ? key.url : String(key))

const toEdgeCacheError =
	(method: EdgeCacheError['method'], key: RequestInfo | URL) => (cause: unknown) => {
		const message = cause instanceof Error ? cause.message : String(cause)

		const reason = Match.value({ method, message, cause }).pipe(
			Match.when(
				{ cause: Match.instanceOf(TypeError) },
				() => new InvalidRequestError({ message, cause })
			),
			Match.when(
				{
					method: 'delete',
					message: (m) => m.endsWith('Subrequests are being rate-limited.'),
					cause: Match.instanceOf(Error),
				},
				() => new RateLimitError({ message, cause })
			),
			Match.when({ cause: { retryable: true } }, () => new NetworkError({ message, cause })),
			Match.orElse(() => new UnknownError({ message, cause }))
		)

		return new EdgeCacheError({ method, url: urlOf(key), reason })
	}

const logCacheError = (message: string) => (err: EdgeCacheError) =>
	Match.valueTags(err.reason, {
		InvalidRequestError: () =>
			Effect.logError(message, err).pipe(Effect.andThen(ErrorReporter.report(Cause.fail(err)))),
		RateLimitError: () => Effect.logWarning(message, err),
		NetworkError: () => Effect.logWarning(message, err),
		UnknownError: () => Effect.logWarning(message, err),
	})

const isStorable = (res: Response) =>
	![101, 206, 304].includes(res.status) &&
	res.type !== 'error' &&
	!(res.headers.get('Vary') ?? '').includes('*') &&
	!(res.headers.get('Cache-Control') ?? '')
		.split(',')
		.some((directive) => ['no-store', 'private'].includes(directive.trim().toLowerCase()))

export const make = (cache: Cache): EdgeCache => {
	const match = Effect.fn('EdgeCache.match', { kind: 'client' })(function* (
		key: RequestInfo | URL,
		options?: CacheQueryOptions
	) {
		const res = yield* Effect.tryPromise({
			try: () => cache.match(key, options),
			catch: toEdgeCacheError('match', key),
		})
		return Option.fromUndefinedOr(res)
	})

	const put = Effect.fn('EdgeCache.put', { kind: 'client' })(function* (
		key: RequestInfo | URL,
		res: Response
	) {
		yield* Effect.tryPromise({
			try: () => cache.put(key, res),
			catch: toEdgeCacheError('put', key),
		})
	})

	const remove = Effect.fn('EdgeCache.delete', { kind: 'client' })(function* (
		key: RequestInfo | URL,
		options?: CacheQueryOptions
	) {
		return yield* Effect.tryPromise({
			try: () => cache.delete(key, options),
			catch: toEdgeCacheError('delete', key),
		})
	})

	const cachedResponse = Effect.fn('EdgeCache.cached')(function* <E, R>(
		request: Request,
		origin: Effect.Effect<Response, E, R>,
		options?: CachedOptions
	) {
		const key = options?.key ?? request
		const ignoreMethod = options?.ignoreMethod ?? false
		const failOnCacheError = options?.onCacheError === 'fail'
		const keyMethod = key instanceof Request ? key.method : 'GET'
		yield* Effect.annotateCurrentSpan('cache.url', urlOf(key))

		if (keyMethod !== 'GET' && !ignoreMethod) {
			yield* Effect.annotateCurrentSpan({ 'cache.status': 'bypass', 'cache.put': false })
			return yield* origin
		}

		const lookup = yield* match(key, { ignoreMethod }).pipe(
			Effect.map((hit) => ({ hit, failed: false })),
			Effect.catchTag('EdgeCacheError', (err) =>
				failOnCacheError
					? Effect.fail(err)
					: logCacheError('edge cache match failed')(err).pipe(
							Effect.as({ hit: Option.none<Response>(), failed: true })
						)
			)
		)
		if (Option.isSome(lookup.hit)) {
			yield* Effect.annotateCurrentSpan({ 'cache.status': 'hit', 'cache.put': false })
			// Matched responses have immutable headers.
			return new Response(lookup.hit.value.body, lookup.hit.value)
		}

		const fromOrigin = yield* origin

		// Response.clone() resets encodeBody to 'automatic'; a Response passed as init keeps it.
		const branches = Option.liftPredicate(
			fromOrigin,
			(r) => keyMethod === 'GET' && isStorable(r)
		).pipe(Option.map((r) => r.body?.tee() ?? [null, null]))
		const res = Option.match(branches, {
			onNone: () => fromOrigin,
			onSome: ([body]) => new Response(body, fromOrigin),
		})
		const candidate = Option.map(branches, ([, body]) => new Response(body, fromOrigin))
		const selected = Option.flatMap(candidate, options?.store ?? Option.some)
		const stored = Option.filter(selected, isStorable)

		// Cancel unread tee branches so the runtime does not buffer them indefinitely.
		const read = [res.body, ...Option.toArray(stored).map((r) => r.body)]
		const unread = new Set(
			[...Option.toArray(candidate), ...Option.toArray(selected)].flatMap(({ body, bodyUsed }) =>
				body === null || bodyUsed || read.includes(body) ? [] : [body]
			)
		)
		for (const body of unread) {
			yield* Effect.ignore(
				Effect.tryPromise({
					try: () => body.cancel(),
					catch: (cause) =>
						new UnknownError({ message: 'cancelling an unread body failed', cause }),
				})
			)
		}

		if (Option.isSome(stored)) {
			yield* waitUntil(
				failOnCacheError
					? put(key, stored.value)
					: put(key, stored.value).pipe(
							Effect.catchTag('EdgeCacheError', logCacheError('edge cache put failed'))
						)
			)
		}

		yield* Effect.annotateCurrentSpan({
			'cache.status': lookup.failed ? 'error' : 'miss',
			'cache.put': Option.isSome(stored),
		})
		return res
	})

	function cached<E, R>(
		request: Request,
		origin: Effect.Effect<Response, E, R>,
		options?: CachedOptions & { readonly onCacheError?: 'log' }
	): Effect.Effect<Response, E, R | Scope.Scope>
	function cached<E, R>(
		request: Request,
		origin: Effect.Effect<Response, E, R>,
		options: CachedOptions
	): Effect.Effect<Response, E | EdgeCacheError, R | Scope.Scope>
	function cached<E, R>(
		request: Request,
		origin: Effect.Effect<Response, E, R>,
		options?: CachedOptions
	): Effect.Effect<Response, E | EdgeCacheError, R | Scope.Scope> {
		return cachedResponse(request, origin, options)
	}

	return EdgeCache.of({ match, put, delete: remove, cached })
}

export const layer: Layer.Layer<EdgeCache> = Layer.sync(EdgeCache, () =>
	make((caches as CacheStorage & { readonly default: Cache }).default)
)

export const open = (name: string): Effect.Effect<EdgeCache, EdgeCacheError> =>
	Effect.tryPromise({
		try: () => caches.open(name),
		catch: toEdgeCacheError('open', name),
	}).pipe(Effect.map(make))
