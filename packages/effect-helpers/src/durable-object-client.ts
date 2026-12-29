import { Effect, Match, Schema } from 'effect'

const ReasonFields = {
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/DurableObjectError/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class OverloadedError extends Schema.TaggedError<OverloadedError>(
	'@repo/effect-helpers/DurableObjectError/OverloadedError'
)('OverloadedError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class RemoteError extends Schema.TaggedError<RemoteError>(
	'@repo/effect-helpers/DurableObjectError/RemoteError'
)('RemoteError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/DurableObjectError/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/DurableObjectError/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type DurableObjectErrorReason =
	| NetworkError
	| OverloadedError
	| RemoteError
	| InvalidRequestError
	| UnknownError

export const DurableObjectErrorReason = Schema.Union([
	NetworkError,
	OverloadedError,
	RemoteError,
	InvalidRequestError,
	UnknownError,
])

export class DurableObjectError extends Schema.TaggedError<DurableObjectError>(
	'@repo/effect-helpers/DurableObjectError'
)('DurableObjectError', {
	method: Schema.String,
	id: Schema.optional(Schema.String),
	reason: DurableObjectErrorReason,
}) {
	override readonly cause = this.reason

	override get message(): string {
		const target = this.id === undefined ? '' : ` for ${this.id}`
		return `Durable Object ${this.method} failed${target}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

const toDurableObjectError =
	(target: Pick<DurableObjectError, 'method' | 'id'>) => (cause: unknown) => {
		// An error thrown by a Durable Object method keeps its `name` but can have an empty message.
		const message = cause instanceof Error ? cause.message || cause.name : String(cause)

		const reason = Match.value({ message, cause }).pipe(
			Match.when({ cause: { overloaded: true } }, (props) => new OverloadedError(props)),
			Match.when({ cause: { retryable: true } }, (props) => new NetworkError(props)),
			Match.when({ cause: { remote: true } }, (props) => new RemoteError(props)),
			Match.when({ cause: Match.instanceOf(TypeError) }, (props) => new InvalidRequestError(props)),
			Match.orElse((props) => new UnknownError(props))
		)

		return new DurableObjectError({ ...target, reason })
	}

type DurableObjectBranded = Rpc.DurableObjectBranded | undefined

type StubMethods<S> = {
	readonly [
		K in keyof S as [S[K]] extends [never]
			? never
			: S[K] extends (...args: never[]) => unknown
				? K
				: never
	]: S[K] extends (...args: infer P) => infer R
		? (...args: P) => Effect.Effect<Awaited<R>, DurableObjectError>
		: never
}

export type Stub<T extends DurableObjectBranded> = {
	readonly id: DurableObjectId
	readonly name: string | undefined
} & StubMethods<DurableObjectStub<T>>

export interface DurableObjectClient<T extends DurableObjectBranded> {
	readonly idFromName: (name: string) => DurableObjectId
	readonly newUniqueId: (options?: DurableObjectNamespaceNewUniqueIdOptions) => DurableObjectId
	readonly idFromString: (id: string) => Effect.Effect<DurableObjectId, DurableObjectError>
	readonly get: (
		id: DurableObjectId,
		options?: DurableObjectNamespaceGetDurableObjectOptions
	) => Effect.Effect<Stub<T>>
	readonly getByName: (
		name: string,
		options?: DurableObjectNamespaceGetDurableObjectOptions
	) => Effect.Effect<Stub<T>>
	readonly jurisdiction: (
		jurisdiction: DurableObjectJurisdiction
	) => Effect.Effect<DurableObjectClient<T>, DurableObjectError>
}

const callMethod = (
	stub: DurableObjectStub<DurableObjectBranded>,
	method: string,
	args: unknown[]
): Effect.Effect<unknown, DurableObjectError> => {
	const id = stub.id.toString()

	return Effect.tryPromise({
		try: async (): Promise<unknown> => Reflect.apply(Reflect.get(stub, method), stub, args),
		catch: toDurableObjectError({ method, id }),
	}).pipe(
		Effect.withSpan(`DurableObject.${method}`, {
			kind: 'client',
			attributes: {
				'durable_object.id': id,
				'durable_object.name': stub.name ?? '',
				'rpc.method': method,
			},
		})
	)
}

const wrapStub = <T extends DurableObjectBranded>(stub: DurableObjectStub<T>): Stub<T> => {
	const target = { id: stub.id, name: stub.name } satisfies {
		readonly id: DurableObjectId
		readonly name: string | undefined
	}
	const proxy = new Proxy(target, {
		get(t, prop) {
			if (prop === 'id' || prop === 'name') {
				return t[prop]
			}

			// `then` would make the stub a thenable that Promise resolution calls.
			if (typeof prop !== 'string' || prop === 'then') {
				return undefined
			}

			return (...args: unknown[]) => callMethod(stub, prop, args)
		},
	})
	return proxy as unknown as Stub<T>
}

export const make = <T extends DurableObjectBranded>(
	namespace: () => DurableObjectNamespace<T>
): DurableObjectClient<T> => ({
	idFromName: (name) => namespace().idFromName(name),
	newUniqueId: (options) => namespace().newUniqueId(options),
	idFromString: (id) =>
		Effect.try({
			try: () => namespace().idFromString(id),
			catch: toDurableObjectError({ method: 'idFromString' }),
		}),
	get: (id, options) => Effect.sync(() => wrapStub(namespace().get(id, options))),
	getByName: (name, options) => Effect.sync(() => wrapStub(namespace().getByName(name, options))),
	jurisdiction: (jurisdiction) =>
		Effect.try({
			try: () => {
				const restricted = namespace().jurisdiction(jurisdiction)
				return make(() => restricted)
			},
			catch: toDurableObjectError({ method: 'jurisdiction' }),
		}),
})
