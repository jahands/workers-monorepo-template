import { Effect, Match, Option, Schema, Stream } from 'effect'

import type { Array } from 'effect'

const ReasonFields = {
	message: Schema.String,
	status: Schema.optional(Schema.Finite),
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class RateLimitError extends Schema.TaggedError<RateLimitError>(
	'@repo/effect-helpers/KvError/RateLimitError'
)('RateLimitError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class InternalError extends Schema.TaggedError<InternalError>(
	'@repo/effect-helpers/KvError/InternalError'
)('InternalError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/KvError/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class PayloadTooLargeError extends Schema.TaggedError<PayloadTooLargeError>(
	'@repo/effect-helpers/KvError/PayloadTooLargeError'
)('PayloadTooLargeError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/KvError/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class JsonParseError extends Schema.TaggedError<JsonParseError>(
	'@repo/effect-helpers/KvError/JsonParseError'
)('JsonParseError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/KvError/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type KvErrorReason =
	| RateLimitError
	| InternalError
	| NetworkError
	| PayloadTooLargeError
	| InvalidRequestError
	| JsonParseError
	| UnknownError

export const KvErrorReason = Schema.Union([
	RateLimitError,
	InternalError,
	NetworkError,
	PayloadTooLargeError,
	InvalidRequestError,
	JsonParseError,
	UnknownError,
])

export class KvError extends Schema.TaggedError<KvError>('@repo/effect-helpers/KvError')(
	'KvError',
	{
		method: Schema.Literals(['get', 'getWithMetadata', 'put', 'delete', 'list']),
		key: Schema.optional(Schema.String),
		keys: Schema.optional(Schema.Array(Schema.String)),
		prefix: Schema.optional(Schema.String),
		reason: KvErrorReason,
	}
) {
	override readonly cause = this.reason

	override get message(): string {
		const target = Match.value<KvError>(this).pipe(
			Match.when({ key: Match.defined }, (e) => ` for key ${e.key}`),
			Match.when({ keys: Match.defined }, (e) => ` for keys ${e.keys.join(', ')}`),
			Match.when({ prefix: Match.defined }, (e) => ` for prefix ${e.prefix}`),
			Match.orElse(() => '')
		)
		return `KV ${this.method} failed${target}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

const toKvError =
	(target: Pick<KvError, 'method' | 'key' | 'keys' | 'prefix'>) => (cause: unknown) => {
		const text = cause instanceof Error ? cause.message : String(cause)

		// The binding throws `KV ${method} failed: ${status} ${statusText}`.
		const [, message = text, status] = text.match(/^KV \w+ failed: ((\d{3}).*)$/s) ?? []

		const reason = Match.value({
			message,
			status: status === undefined ? undefined : Number(status),
			cause,
		}).pipe(
			Match.when({ status: 429 }, (props) => new RateLimitError(props)),
			Match.when({ status: 413 }, (props) => new PayloadTooLargeError(props)),
			Match.when(
				{ status: (s) => s !== undefined && s >= 500 },
				(props) => new InternalError(props)
			),
			Match.when({ status: Match.number }, (props) => new InvalidRequestError(props)),
			Match.when({ cause: Match.instanceOf(TypeError) }, (props) => new InvalidRequestError(props)),
			Match.when({ cause: Match.instanceOf(SyntaxError) }, (props) => new JsonParseError(props)),
			Match.when({ cause: { retryable: true } }, (props) => new NetworkError(props)),
			Match.orElse((props) => new UnknownError(props))
		)

		return new KvError({ ...target, reason })
	}

export type ValueType = 'text' | 'json' | 'arrayBuffer' | 'stream'
type ValueOf = {
	text: string
	json: unknown
	arrayBuffer: ArrayBuffer
	stream: ReadableStream
}
export type BulkValueType = 'text' | 'json'

export interface GetOptions<T extends ValueType> {
	readonly type: T
	readonly cacheTtl?: number
}

export interface ValueWithMetadata<V> {
	readonly value: Option.Option<V>
	readonly metadata: Option.Option<unknown>
	readonly cacheStatus: Option.Option<string>
}

export type PutValue = string | ArrayBuffer | ArrayBufferView | ReadableStream

export interface KvClient<Key extends string = string> {
	readonly get: {
		(key: Key, options?: Partial<GetOptions<'text'>>): Effect.Effect<Option.Option<string>, KvError>
		<T extends ValueType>(
			key: Key,
			options: GetOptions<T>
		): Effect.Effect<Option.Option<ValueOf[T]>, KvError>
	}
	readonly getMany: <T extends BulkValueType = 'text'>(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<T>>
	) => Effect.Effect<ReadonlyMap<Key, Option.Option<ValueOf[T]>>, KvError>
	readonly getWithMetadata: {
		(
			key: Key,
			options?: Partial<GetOptions<'text'>>
		): Effect.Effect<ValueWithMetadata<string>, KvError>
		<T extends ValueType>(
			key: Key,
			options: GetOptions<T>
		): Effect.Effect<ValueWithMetadata<ValueOf[T]>, KvError>
	}
	readonly getManyWithMetadata: <T extends BulkValueType = 'text'>(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<T>>
	) => Effect.Effect<ReadonlyMap<Key, ValueWithMetadata<ValueOf[T]>>, KvError>
	readonly put: (
		key: Key,
		value: PutValue,
		options?: KVNamespacePutOptions
	) => Effect.Effect<void, KvError>
	readonly delete: (key: Key) => Effect.Effect<void, KvError>
	readonly list: (
		options?: KVNamespaceListOptions
	) => Stream.Stream<KVNamespaceListResult<unknown, Key>, KvError>
}

const toValueWithMetadata = <V>(
	result: KVNamespaceGetWithMetadataResult<V, unknown> | null | undefined
): ValueWithMetadata<V> => ({
	value: Option.fromNullOr(result?.value ?? null),
	metadata: Option.fromNullOr(result?.metadata ?? null),
	cacheStatus: Option.fromNullOr(result?.cacheStatus ?? null),
})

const parseBulkValue =
	(type: BulkValueType, target: Pick<KvError, 'method' | 'key'>) =>
	(text: string): Effect.Effect<unknown, KvError> =>
		type === 'json'
			? // @effect-diagnostics-next-line globalJsonInEffect:off
				Effect.try({ try: (): unknown => JSON.parse(text), catch: toKvError(target) })
			: Effect.succeed(text)

export const make = <Key extends string = string>(namespace: KVNamespace<Key>): KvClient<Key> => {
	const getValue = Effect.fn('KvClient.get', { kind: 'client' })(function* (
		key: Key,
		options?: Partial<GetOptions<ValueType>>
	) {
		const type = options?.type ?? 'text'
		const cacheTtl = options?.cacheTtl
		yield* Effect.annotateCurrentSpan({ 'kv.key': key, 'kv.type': type })

		const value = yield* Effect.tryPromise({
			try: () =>
				Match.value(type).pipe(
					Match.withReturnType<Promise<unknown>>(),
					Match.when('text', (t) => namespace.get(key, { type: t, cacheTtl })),
					Match.when('json', (t) => namespace.get(key, { type: t, cacheTtl })),
					Match.when('arrayBuffer', (t) => namespace.get(key, { type: t, cacheTtl })),
					Match.when('stream', (t) => namespace.get(key, { type: t, cacheTtl })),
					Match.exhaustive
				),
			catch: toKvError({ method: 'get', key }),
		})
		return Option.fromNullOr(value)
	})

	function get(
		key: Key,
		options?: Partial<GetOptions<'text'>>
	): Effect.Effect<Option.Option<string>, KvError>
	function get<T extends ValueType>(
		key: Key,
		options: GetOptions<T>
	): Effect.Effect<Option.Option<ValueOf[T]>, KvError>
	function get(
		key: Key,
		options?: Partial<GetOptions<ValueType>>
	): Effect.Effect<Option.Option<unknown>, KvError> {
		return getValue(key, options)
	}

	const getValueWithMetadata = Effect.fn('KvClient.getWithMetadata', { kind: 'client' })(function* (
		key: Key,
		options?: Partial<GetOptions<ValueType>>
	) {
		const type = options?.type ?? 'text'
		const cacheTtl = options?.cacheTtl
		yield* Effect.annotateCurrentSpan({ 'kv.key': key, 'kv.type': type })

		const result = yield* Effect.tryPromise({
			try: () =>
				Match.value(type).pipe(
					Match.withReturnType<Promise<KVNamespaceGetWithMetadataResult<unknown, unknown>>>(),
					Match.when('text', (t) => namespace.getWithMetadata(key, { type: t, cacheTtl })),
					Match.when('json', (t) => namespace.getWithMetadata(key, { type: t, cacheTtl })),
					Match.when('arrayBuffer', (t) => namespace.getWithMetadata(key, { type: t, cacheTtl })),
					Match.when('stream', (t) => namespace.getWithMetadata(key, { type: t, cacheTtl })),
					Match.exhaustive
				),
			catch: toKvError({ method: 'getWithMetadata', key }),
		})
		return toValueWithMetadata(result)
	})

	function getWithMetadata(
		key: Key,
		options?: Partial<GetOptions<'text'>>
	): Effect.Effect<ValueWithMetadata<string>, KvError>
	function getWithMetadata<T extends ValueType>(
		key: Key,
		options: GetOptions<T>
	): Effect.Effect<ValueWithMetadata<ValueOf[T]>, KvError>
	function getWithMetadata(
		key: Key,
		options?: Partial<GetOptions<ValueType>>
	): Effect.Effect<ValueWithMetadata<unknown>, KvError> {
		return getValueWithMetadata(key, options)
	}

	const getManyValues = Effect.fn('KvClient.getMany', { kind: 'client' })(function* (
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<BulkValueType>>
	) {
		const type = options?.type ?? 'text'
		const cacheTtl = options?.cacheTtl
		yield* Effect.annotateCurrentSpan({ 'kv.keys.count': keys.length, 'kv.type': type })

		const values = yield* Effect.tryPromise({
			try: () => namespace.get([...keys], { type: 'text', cacheTtl }),
			catch: toKvError({ method: 'get', keys }),
		})
		return new Map(
			yield* Effect.forEach(
				keys,
				(key) =>
					Option.fromNullOr(values.get(key) ?? null).pipe(
						Option.map(parseBulkValue(type, { method: 'get', key })),
						Effect.transposeOption,
						Effect.map((value) => [key, value] as const)
					),
				{ concurrency: 1 }
			)
		)
	})

	function getMany<T extends BulkValueType = 'text'>(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<T>>
	): Effect.Effect<ReadonlyMap<Key, Option.Option<ValueOf[T]>>, KvError>
	function getMany(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<BulkValueType>>
	): Effect.Effect<ReadonlyMap<Key, Option.Option<unknown>>, KvError> {
		return getManyValues(keys, options)
	}

	const getManyValuesWithMetadata = Effect.fn('KvClient.getManyWithMetadata', {
		kind: 'client',
	})(function* (
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<BulkValueType>>
	) {
		const type = options?.type ?? 'text'
		const cacheTtl = options?.cacheTtl
		yield* Effect.annotateCurrentSpan({ 'kv.keys.count': keys.length, 'kv.type': type })

		const results = yield* Effect.tryPromise({
			try: () => namespace.getWithMetadata([...keys], { type: 'text', cacheTtl }),
			catch: toKvError({ method: 'getWithMetadata', keys }),
		})
		return new Map(
			yield* Effect.forEach(
				keys,
				(key) => {
					const result = toValueWithMetadata(results.get(key))
					return Option.map(
						result.value,
						parseBulkValue(type, { method: 'getWithMetadata', key })
					).pipe(
						Effect.transposeOption,
						Effect.map((value) => [key, { ...result, value }] as const)
					)
				},
				{ concurrency: 1 }
			)
		)
	})

	function getManyWithMetadata<T extends BulkValueType = 'text'>(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<T>>
	): Effect.Effect<ReadonlyMap<Key, ValueWithMetadata<ValueOf[T]>>, KvError>
	function getManyWithMetadata(
		keys: Array.NonEmptyReadonlyArray<Key>,
		options?: Partial<GetOptions<BulkValueType>>
	): Effect.Effect<ReadonlyMap<Key, ValueWithMetadata<unknown>>, KvError> {
		return getManyValuesWithMetadata(keys, options)
	}

	const put = Effect.fn('KvClient.put', { kind: 'client' })(function* (
		key: Key,
		value: PutValue,
		options?: KVNamespacePutOptions
	) {
		yield* Effect.annotateCurrentSpan('kv.key', key)

		yield* Effect.tryPromise({
			try: () => namespace.put(key, value, options),
			catch: toKvError({ method: 'put', key }),
		})
	})

	const remove = Effect.fn('KvClient.delete', { kind: 'client' })(function* (key: Key) {
		yield* Effect.annotateCurrentSpan('kv.key', key)

		yield* Effect.tryPromise({
			try: () => namespace.delete(key),
			catch: toKvError({ method: 'delete', key }),
		})
	})

	const listPage = Effect.fn('KvClient.list', { kind: 'client' })(function* (
		options: KVNamespaceListOptions
	) {
		const prefix = options.prefix ?? undefined
		yield* Effect.annotateCurrentSpan({
			'kv.prefix': prefix ?? '',
			'kv.cursor': options.cursor ?? '',
		})

		return yield* Effect.tryPromise({
			try: () => namespace.list(options),
			catch: toKvError({ method: 'list', prefix }),
		})
	})

	return {
		get,
		getMany,
		getWithMetadata,
		getManyWithMetadata,
		put,
		delete: remove,
		list: (options) =>
			Stream.paginate<string | undefined, KVNamespaceListResult<unknown, Key>, KvError>(
				options?.cursor ?? undefined,
				(cursor) =>
					listPage({ ...options, cursor }).pipe(
						Effect.map(
							(page) =>
								[[page], page.list_complete ? Option.none() : Option.some(page.cursor)] as const
						)
					)
			),
	}
}
