import { Context, Effect, Exit, Layer, Match, Option, Schema } from 'effect'

import { DurableObjectContext } from './services'

const ReasonFields = {
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/DurableObjectStorageError/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class OverloadedError extends Schema.TaggedError<OverloadedError>(
	'@repo/effect-helpers/DurableObjectStorageError/OverloadedError'
)('OverloadedError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/DurableObjectStorageError/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class PayloadTooLargeError extends Schema.TaggedError<PayloadTooLargeError>(
	'@repo/effect-helpers/DurableObjectStorageError/PayloadTooLargeError'
)('PayloadTooLargeError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/DurableObjectStorageError/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type DurableObjectStorageErrorReason =
	| NetworkError
	| OverloadedError
	| InvalidRequestError
	| PayloadTooLargeError
	| UnknownError

export const DurableObjectStorageErrorReason = Schema.Union([
	NetworkError,
	OverloadedError,
	InvalidRequestError,
	PayloadTooLargeError,
	UnknownError,
])

export class DurableObjectStorageError extends Schema.TaggedError<DurableObjectStorageError>(
	'@repo/effect-helpers/DurableObjectStorageError'
)('DurableObjectStorageError', {
	method: Schema.Literals([
		'get',
		'list',
		'put',
		'delete',
		'deleteAll',
		'transaction',
		'rollback',
		'getAlarm',
		'setAlarm',
		'deleteAlarm',
		'sync',
		'transactionSync',
		'kv.get',
		'kv.list',
		'kv.put',
		'kv.delete',
		'getCurrentBookmark',
		'getBookmarkForTime',
		'onNextSessionRestoreBookmark',
	]),
	key: Schema.optional(Schema.String),
	keys: Schema.optional(Schema.Array(Schema.String)),
	reason: DurableObjectStorageErrorReason,
}) {
	override readonly cause = this.reason

	override get message(): string {
		const target = Match.value<DurableObjectStorageError>(this).pipe(
			Match.when({ key: Match.defined }, (e) => ` for key ${e.key}`),
			Match.when({ keys: Match.defined }, (e) => ` for keys ${e.keys.join(', ')}`),
			Match.orElse(() => '')
		)
		return `Durable Object storage ${this.method} failed${target}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

type Target = Pick<DurableObjectStorageError, 'method' | 'key' | 'keys'>

const toStorageError = (target: Target) => (cause: unknown) => {
	const message = cause instanceof Error ? cause.message : String(cause)

	const reason = Match.value({ message, cause }).pipe(
		Match.when({ cause: { overloaded: true } }, (props) => new OverloadedError(props)),
		Match.when({ cause: { retryable: true } }, (props) => new NetworkError(props)),
		Match.when(
			{ message: (m) => m.startsWith('Values cannot be larger than') },
			(props) => new PayloadTooLargeError(props)
		),
		Match.whenOr(
			{ cause: Match.instanceOf(TypeError) },
			{ cause: Match.instanceOf(RangeError) },
			{ cause: { name: 'DataCloneError' } },
			(props) => new InvalidRequestError(props)
		),
		Match.orElse((props) => new UnknownError(props))
	)

	return new DurableObjectStorageError({ ...target, reason })
}

const callStorage = <A>(
	target: Target,
	call: (signal: AbortSignal) => PromiseLike<A>
): Effect.Effect<A, DurableObjectStorageError> =>
	Effect.tryPromise({ try: call, catch: toStorageError(target) })

const keyTarget = (keyOrKeys: string | readonly string[]): Pick<Target, 'key' | 'keys'> =>
	typeof keyOrKeys === 'string' ? { key: keyOrKeys } : { keys: keyOrKeys }

const annotateKeys = (target: Pick<Target, 'key' | 'keys'>) =>
	Effect.annotateCurrentSpan(
		target.key === undefined
			? { 'durable_object.storage.keys.count': target.keys?.length ?? 0 }
			: { 'durable_object.storage.key': target.key }
	)

export interface DurableObjectStorageOperations {
	readonly get: {
		<T = unknown>(
			key: string,
			options?: DurableObjectGetOptions
		): Effect.Effect<Option.Option<T>, DurableObjectStorageError>
		<T = unknown>(
			keys: readonly string[],
			options?: DurableObjectGetOptions
		): Effect.Effect<ReadonlyMap<string, T>, DurableObjectStorageError>
	}
	readonly list: <T = unknown>(
		options?: DurableObjectListOptions
	) => Effect.Effect<ReadonlyMap<string, T>, DurableObjectStorageError>
	readonly put: {
		<T>(
			key: string,
			value: T,
			options?: DurableObjectPutOptions
		): Effect.Effect<void, DurableObjectStorageError>
		<T>(
			entries: Record<string, T>,
			options?: DurableObjectPutOptions
		): Effect.Effect<void, DurableObjectStorageError>
	}
	readonly delete: {
		(
			key: string,
			options?: DurableObjectPutOptions
		): Effect.Effect<boolean, DurableObjectStorageError>
		(
			keys: readonly string[],
			options?: DurableObjectPutOptions
		): Effect.Effect<number, DurableObjectStorageError>
	}
	readonly getAlarm: (
		options?: DurableObjectGetAlarmOptions
	) => Effect.Effect<Option.Option<number>, DurableObjectStorageError>
	readonly setAlarm: (
		scheduledTime: number | Date,
		options?: DurableObjectSetAlarmOptions
	) => Effect.Effect<void, DurableObjectStorageError>
	readonly deleteAlarm: (
		options?: DurableObjectSetAlarmOptions
	) => Effect.Effect<void, DurableObjectStorageError>
}

export interface DurableObjectTransactionClient extends DurableObjectStorageOperations {
	readonly rollback: Effect.Effect<void, DurableObjectStorageError>
}

export interface SyncKvClient {
	readonly get: <T = unknown>(
		key: string
	) => Effect.Effect<Option.Option<T>, DurableObjectStorageError>
	readonly list: <T = unknown>(
		options?: SyncKvListOptions
	) => Effect.Effect<ReadonlyArray<readonly [string, T]>, DurableObjectStorageError>
	readonly put: <T>(key: string, value: T) => Effect.Effect<void, DurableObjectStorageError>
	readonly delete: (key: string) => Effect.Effect<boolean, DurableObjectStorageError>
}

export interface DurableObjectStorageClient extends DurableObjectStorageOperations {
	readonly deleteAll: (
		options?: DurableObjectPutOptions
	) => Effect.Effect<void, DurableObjectStorageError>
	readonly transaction: <A, E, R>(
		closure: (txn: DurableObjectTransactionClient) => Effect.Effect<A, E, R>
	) => Effect.Effect<A, E | DurableObjectStorageError, R>
	readonly transactionSync: <T>(closure: () => T) => Effect.Effect<T, DurableObjectStorageError>
	readonly sync: Effect.Effect<void, DurableObjectStorageError>
	readonly kv: SyncKvClient
	readonly getCurrentBookmark: Effect.Effect<string, DurableObjectStorageError>
	readonly getBookmarkForTime: (
		timestamp: number | Date
	) => Effect.Effect<string, DurableObjectStorageError>
	readonly onNextSessionRestoreBookmark: (
		bookmark: string
	) => Effect.Effect<string, DurableObjectStorageError>
}

// @effect-diagnostics-next-line serviceNotAsClass:off
export const DurableObjectStorageClient = Context.Service<DurableObjectStorageClient>(
	'@repo/effect-helpers/DurableObjectStorageClient'
)

type StorageLike = DurableObjectStorage | DurableObjectTransaction

const getValues = Effect.fn('DurableObjectStorage.get', { kind: 'client' })(function* (
	storage: StorageLike,
	keyOrKeys: string | readonly string[],
	options?: DurableObjectGetOptions
) {
	const target = { method: 'get', ...keyTarget(keyOrKeys) } satisfies Target
	yield* annotateKeys(target)

	if (typeof keyOrKeys === 'string') {
		const value = yield* callStorage(target, () => storage.get(keyOrKeys, options))
		return Option.fromUndefinedOr(value)
	}

	return yield* callStorage(target, () => storage.get([...keyOrKeys], options))
})

const listValues = Effect.fn('DurableObjectStorage.list', { kind: 'client' })(function* (
	storage: StorageLike,
	options?: DurableObjectListOptions
) {
	yield* Effect.annotateCurrentSpan({
		'durable_object.storage.prefix': options?.prefix ?? '',
		'durable_object.storage.start': options?.start ?? options?.startAfter ?? '',
	})

	return yield* callStorage({ method: 'list' }, () => storage.list(options))
})

type PutValueArgs = readonly [key: string, value: unknown, options?: DurableObjectPutOptions]
type PutArgs =
	| PutValueArgs
	| readonly [entries: Record<string, unknown>, options?: DurableObjectPutOptions]

const isPutValue = (args: PutArgs): args is PutValueArgs => typeof args[0] === 'string'

const putValues = Effect.fn('DurableObjectStorage.put', { kind: 'client' })(function* (
	storage: StorageLike,
	args: PutArgs
) {
	const target = {
		method: 'put',
		...keyTarget(isPutValue(args) ? args[0] : Object.keys(args[0])),
	} satisfies Target
	yield* annotateKeys(target)

	yield* callStorage(target, () =>
		isPutValue(args) ? storage.put(args[0], args[1], args[2]) : storage.put(args[0], args[1])
	)
})

const deleteValues = Effect.fn('DurableObjectStorage.delete', { kind: 'client' })(function* (
	storage: StorageLike,
	keyOrKeys: string | readonly string[],
	options?: DurableObjectPutOptions
) {
	const target = { method: 'delete', ...keyTarget(keyOrKeys) } satisfies Target
	yield* annotateKeys(target)

	return yield* callStorage<boolean | number>(target, () =>
		typeof keyOrKeys === 'string'
			? storage.delete(keyOrKeys, options)
			: storage.delete([...keyOrKeys], options)
	)
})

const getAlarm = Effect.fn('DurableObjectStorage.getAlarm', { kind: 'client' })(function* (
	storage: StorageLike,
	options?: DurableObjectGetAlarmOptions
) {
	const alarm = yield* callStorage({ method: 'getAlarm' }, () => storage.getAlarm(options))
	return Option.fromNullOr(alarm)
})

const setAlarm = Effect.fn('DurableObjectStorage.setAlarm', { kind: 'client' })(function* (
	storage: StorageLike,
	scheduledTime: number | Date,
	options?: DurableObjectSetAlarmOptions
) {
	yield* callStorage({ method: 'setAlarm' }, () => storage.setAlarm(scheduledTime, options))
})

const deleteAlarm = Effect.fn('DurableObjectStorage.deleteAlarm', { kind: 'client' })(function* (
	storage: StorageLike,
	options?: DurableObjectSetAlarmOptions
) {
	yield* callStorage({ method: 'deleteAlarm' }, () => storage.deleteAlarm(options))
})

const operations = (storage: StorageLike): DurableObjectStorageOperations => {
	function get<T = unknown>(
		key: string,
		options?: DurableObjectGetOptions
	): Effect.Effect<Option.Option<T>, DurableObjectStorageError>
	function get<T = unknown>(
		keys: readonly string[],
		options?: DurableObjectGetOptions
	): Effect.Effect<ReadonlyMap<string, T>, DurableObjectStorageError>
	function get(
		keyOrKeys: string | readonly string[],
		options?: DurableObjectGetOptions
	): Effect.Effect<
		Option.Option<unknown> | ReadonlyMap<string, unknown>,
		DurableObjectStorageError
	> {
		return getValues(storage, keyOrKeys, options)
	}

	function list<T = unknown>(
		options?: DurableObjectListOptions
	): Effect.Effect<ReadonlyMap<string, T>, DurableObjectStorageError>
	function list(
		options?: DurableObjectListOptions
	): Effect.Effect<ReadonlyMap<string, unknown>, DurableObjectStorageError> {
		return listValues(storage, options)
	}

	function put<T>(
		key: string,
		value: T,
		options?: DurableObjectPutOptions
	): Effect.Effect<void, DurableObjectStorageError>
	function put<T>(
		entries: Record<string, T>,
		options?: DurableObjectPutOptions
	): Effect.Effect<void, DurableObjectStorageError>
	function put(...args: PutArgs): Effect.Effect<void, DurableObjectStorageError> {
		return putValues(storage, args)
	}

	function remove(
		key: string,
		options?: DurableObjectPutOptions
	): Effect.Effect<boolean, DurableObjectStorageError>
	function remove(
		keys: readonly string[],
		options?: DurableObjectPutOptions
	): Effect.Effect<number, DurableObjectStorageError>
	function remove(
		keyOrKeys: string | readonly string[],
		options?: DurableObjectPutOptions
	): Effect.Effect<boolean | number, DurableObjectStorageError> {
		return deleteValues(storage, keyOrKeys, options)
	}

	return {
		get,
		list,
		put,
		delete: remove,
		getAlarm: (options) => getAlarm(storage, options),
		setAlarm: (scheduledTime, options) => setAlarm(storage, scheduledTime, options),
		deleteAlarm: (options) => deleteAlarm(storage, options),
	}
}

const rollback = Effect.fn('DurableObjectStorage.rollback', { kind: 'client' })(function* (
	txn: DurableObjectTransaction
) {
	yield* Effect.try({
		try: () => txn.rollback(),
		catch: toStorageError({ method: 'rollback' }),
	})
})

export const make = (storage: DurableObjectStorage): DurableObjectStorageClient => {
	const transaction = Effect.fn('DurableObjectStorage.transaction', { kind: 'client' })(function* <
		A,
		E,
		R,
	>(closure: (txn: DurableObjectTransactionClient) => Effect.Effect<A, E, R>) {
		const context = yield* Effect.context<R>()
		const state: { exit: Exit.Exit<A, E> | undefined } = { exit: undefined }

		yield* callStorage({ method: 'transaction' }, (signal) =>
			storage.transaction((txn) =>
				// The transaction rolls back when its closure rejects.
				Effect.runPromiseWith(context)(
					closure({ ...operations(txn), rollback: rollback(txn) }).pipe(
						Effect.onExit((exit) =>
							Effect.sync(() => {
								state.exit = exit
							})
						),
						Effect.asVoid
					),
					{ signal }
				)
			)
		).pipe(
			Effect.catchIf(
				() => state.exit !== undefined && Exit.isFailure(state.exit),
				() => Effect.void
			)
		)

		if (state.exit === undefined) {
			return yield* Effect.die(new Error('the transaction closure did not run'))
		}

		return yield* state.exit
	})

	const transactionSync = Effect.fn('DurableObjectStorage.transactionSync', { kind: 'client' })(
		function* <T>(closure: () => T) {
			return yield* Effect.try({
				try: () => storage.transactionSync(closure),
				catch: toStorageError({ method: 'transactionSync' }),
			})
		}
	)

	const deleteAll = Effect.fn('DurableObjectStorage.deleteAll', { kind: 'client' })(function* (
		options?: DurableObjectPutOptions
	) {
		yield* callStorage({ method: 'deleteAll' }, () => storage.deleteAll(options))
	})

	const sync = callStorage({ method: 'sync' }, () => storage.sync()).pipe(
		Effect.withSpan('DurableObjectStorage.sync', { kind: 'client' })
	)

	const kvGet = Effect.fn('DurableObjectStorage.kv.get', { kind: 'client' })(function* (
		key: string
	) {
		yield* Effect.annotateCurrentSpan('durable_object.storage.key', key)

		const value = yield* Effect.try({
			try: (): unknown => storage.kv.get(key),
			catch: toStorageError({ method: 'kv.get', key }),
		})
		return Option.fromUndefinedOr(value)
	})

	const kvList = Effect.fn('DurableObjectStorage.kv.list', { kind: 'client' })(function* (
		options?: SyncKvListOptions
	) {
		yield* Effect.annotateCurrentSpan({
			'durable_object.storage.prefix': options?.prefix ?? '',
			'durable_object.storage.start': options?.start ?? options?.startAfter ?? '',
		})

		return yield* Effect.try({
			try: (): ReadonlyArray<readonly [string, unknown]> => Array.from(storage.kv.list(options)),
			catch: toStorageError({ method: 'kv.list' }),
		})
	})

	const kvPut = Effect.fn('DurableObjectStorage.kv.put', { kind: 'client' })(function* (
		key: string,
		value: unknown
	) {
		yield* Effect.annotateCurrentSpan('durable_object.storage.key', key)

		yield* Effect.try({
			try: () => storage.kv.put(key, value),
			catch: toStorageError({ method: 'kv.put', key }),
		})
	})

	const kvDelete = Effect.fn('DurableObjectStorage.kv.delete', { kind: 'client' })(function* (
		key: string
	) {
		yield* Effect.annotateCurrentSpan('durable_object.storage.key', key)

		return yield* Effect.try({
			try: () => storage.kv.delete(key),
			catch: toStorageError({ method: 'kv.delete', key }),
		})
	})

	function kvGetTyped<T = unknown>(
		key: string
	): Effect.Effect<Option.Option<T>, DurableObjectStorageError>
	function kvGetTyped(
		key: string
	): Effect.Effect<Option.Option<unknown>, DurableObjectStorageError> {
		return kvGet(key)
	}

	function kvListTyped<T = unknown>(
		options?: SyncKvListOptions
	): Effect.Effect<ReadonlyArray<readonly [string, T]>, DurableObjectStorageError>
	function kvListTyped(
		options?: SyncKvListOptions
	): Effect.Effect<ReadonlyArray<readonly [string, unknown]>, DurableObjectStorageError> {
		return kvList(options)
	}

	const getCurrentBookmark = callStorage({ method: 'getCurrentBookmark' }, () =>
		storage.getCurrentBookmark()
	).pipe(Effect.withSpan('DurableObjectStorage.getCurrentBookmark', { kind: 'client' }))

	const getBookmarkForTime = Effect.fn('DurableObjectStorage.getBookmarkForTime', {
		kind: 'client',
	})(function* (timestamp: number | Date) {
		return yield* callStorage({ method: 'getBookmarkForTime' }, () =>
			storage.getBookmarkForTime(timestamp)
		)
	})

	const onNextSessionRestoreBookmark = Effect.fn(
		'DurableObjectStorage.onNextSessionRestoreBookmark',
		{ kind: 'client' }
	)(function* (bookmark: string) {
		return yield* callStorage({ method: 'onNextSessionRestoreBookmark' }, () =>
			storage.onNextSessionRestoreBookmark(bookmark)
		)
	})

	return {
		...operations(storage),
		deleteAll,
		transaction,
		transactionSync,
		sync,
		kv: { get: kvGetTyped, list: kvListTyped, put: kvPut, delete: kvDelete },
		getCurrentBookmark,
		getBookmarkForTime,
		onNextSessionRestoreBookmark,
	}
}

export const layer: Layer.Layer<DurableObjectStorageClient, never, DurableObjectContext> =
	Layer.effect(
		DurableObjectStorageClient,
		DurableObjectContext.useSync((ctx) => make(ctx.storage))
	)
