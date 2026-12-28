import { Data, Effect, Match, Option, Schema, Stream } from 'effect'

const CodeFields = {
	code: Schema.Finite,
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

const ReasonFields = {
	code: Schema.optional(Schema.Finite),
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class InternalError extends Schema.TaggedError<InternalError>(
	'@repo/effect-helpers/R2Error/InternalError'
)('InternalError', CodeFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class RateLimitError extends Schema.TaggedError<RateLimitError>(
	'@repo/effect-helpers/R2Error/RateLimitError'
)('RateLimitError', CodeFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/R2Error/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/R2Error/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class PayloadTooLargeError extends Schema.TaggedError<PayloadTooLargeError>(
	'@repo/effect-helpers/R2Error/PayloadTooLargeError'
)('PayloadTooLargeError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class RangeNotSatisfiableError extends Schema.TaggedError<RangeNotSatisfiableError>(
	'@repo/effect-helpers/R2Error/RangeNotSatisfiableError'
)('RangeNotSatisfiableError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class ChecksumMismatchError extends Schema.TaggedError<ChecksumMismatchError>(
	'@repo/effect-helpers/R2Error/ChecksumMismatchError'
)('ChecksumMismatchError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class NoSuchUploadError extends Schema.TaggedError<NoSuchUploadError>(
	'@repo/effect-helpers/R2Error/NoSuchUploadError'
)('NoSuchUploadError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InvalidPartError extends Schema.TaggedError<InvalidPartError>(
	'@repo/effect-helpers/R2Error/InvalidPartError'
)('InvalidPartError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class ObjectLockedError extends Schema.TaggedError<ObjectLockedError>(
	'@repo/effect-helpers/R2Error/ObjectLockedError'
)('ObjectLockedError', CodeFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/R2Error/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type R2ErrorReason =
	| InternalError
	| RateLimitError
	| NetworkError
	| InvalidRequestError
	| PayloadTooLargeError
	| RangeNotSatisfiableError
	| ChecksumMismatchError
	| NoSuchUploadError
	| InvalidPartError
	| ObjectLockedError
	| UnknownError

export const R2ErrorReason = Schema.Union([
	InternalError,
	RateLimitError,
	NetworkError,
	InvalidRequestError,
	PayloadTooLargeError,
	RangeNotSatisfiableError,
	ChecksumMismatchError,
	NoSuchUploadError,
	InvalidPartError,
	ObjectLockedError,
	UnknownError,
])

export class R2Error extends Schema.TaggedError<R2Error>('@repo/effect-helpers/R2Error')(
	'R2Error',
	{
		method: Schema.Literals([
			'get',
			'head',
			'put',
			'delete',
			'list',
			'createMultipartUpload',
			'uploadPart',
			'completeMultipartUpload',
			'abortMultipartUpload',
			'resumeMultipartUpload',
		]),
		key: Schema.optional(Schema.String),
		uploadId: Schema.optional(Schema.String),
		partNumber: Schema.optional(Schema.Finite),
		reason: R2ErrorReason,
	}
) {
	override readonly cause = this.reason

	override get message(): string {
		const target = this.key === undefined ? '' : ` for key ${this.key}`
		const upload = this.uploadId === undefined ? '' : ` upload ${this.uploadId}`
		const part = this.partNumber === undefined ? '' : ` part ${this.partNumber}`
		return `R2 ${this.method} failed${target}${upload}${part}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

// workerd rejects an invalid `ssecKey` or `onlyIf` ETag header with a plain Error.
const workerdValidationMessage =
	/^(SSE-C Key |Comma was expected to separate etags\. |Weak etags must start with W\/|Unclosed double quote for Etag$|Invalid ETag in if-(none-)?match header$)/

const toR2Error =
	(target: Pick<R2Error, 'method' | 'key' | 'uploadId' | 'partNumber'>) => (cause: unknown) => {
		const text = cause instanceof Error ? cause.message : String(cause)

		// The binding throws `${action}: ${message} (${code})`; Miniflare's BadDigest message spans lines.
		const [, , message = text, code] = text.match(/^(\w+): (.*) \((\d+)\)$/s) ?? []

		const reason = Match.value({
			message,
			code: code === undefined ? undefined : Number(code),
			cause,
		}).pipe(
			Match.whenOr({ code: 10001 }, { code: 10043 }, (props) => new InternalError(props)),
			Match.when({ code: 10058 }, (props) => new RateLimitError(props)),
			Match.when({ code: 10054 }, (props) => new NetworkError(props)),
			Match.whenOr(
				{ code: 10020 },
				{ code: 10013 },
				{ code: 10014 },
				{ code: 10022 },
				{ code: 10029 },
				{ code: 10033 },
				(props) => new InvalidRequestError(props)
			),
			Match.whenOr({ code: 100100 }, { code: 10012 }, (props) => new PayloadTooLargeError(props)),
			Match.when({ code: 10039 }, (props) => new RangeNotSatisfiableError(props)),
			Match.when({ code: 10037 }, (props) => new ChecksumMismatchError(props)),
			Match.when({ code: 10024 }, (props) => new NoSuchUploadError(props)),
			Match.whenOr(
				{ code: 10011 },
				{ code: 10025 },
				{ code: 10048 },
				(props) => new InvalidPartError(props)
			),
			Match.when({ code: 10069 }, (props) => new ObjectLockedError(props)),
			Match.when({ code: Match.number }, (props) => new UnknownError(props)),
			Match.whenOr(
				{ cause: Match.instanceOf(TypeError) },
				{ cause: Match.instanceOf(RangeError) },
				(props) => new InvalidRequestError(props)
			),
			Match.when(
				{ message: (m) => workerdValidationMessage.test(m), cause: Match.instanceOf(Error) },
				(props) => new InvalidRequestError(props)
			),
			Match.when({ cause: { retryable: true } }, (props) => new NetworkError(props)),
			Match.orElse((props) => new UnknownError(props))
		)

		return new R2Error({ ...target, reason })
	}

// @effect-diagnostics-next-line preferSchemaTaggedError:off
export class R2PreconditionFailed extends Data.TaggedError('R2PreconditionFailed')<{
	readonly method: 'get' | 'put'
	readonly key: string
	readonly object: R2Object | undefined
}> {
	override get message(): string {
		return `R2 ${this.method} precondition failed for key ${this.key}`
	}

	get isRetryable(): boolean {
		return false
	}
}

export type R2GetPreconditionFailed = R2PreconditionFailed & {
	readonly method: 'get'
	readonly object: R2Object
}
export type R2PutPreconditionFailed = R2PreconditionFailed & {
	readonly method: 'put'
	readonly object: undefined
}

export type PutValue = ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null
export type UploadPartValue = ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob

export interface MultipartUpload {
	readonly key: string
	readonly uploadId: string
	readonly uploadPart: (
		partNumber: number,
		value: UploadPartValue,
		options?: R2UploadPartOptions
	) => Effect.Effect<R2UploadedPart, R2Error>
	readonly abort: Effect.Effect<void, R2Error>
	readonly complete: (parts: readonly R2UploadedPart[]) => Effect.Effect<R2Object, R2Error>
}

export interface R2Client {
	readonly get: {
		(
			key: string,
			options?: R2GetOptions & { readonly onlyIf?: undefined }
		): Effect.Effect<Option.Option<R2ObjectBody>, R2Error>
		(
			key: string,
			options: R2GetOptions
		): Effect.Effect<Option.Option<R2ObjectBody>, R2Error | R2GetPreconditionFailed>
	}
	readonly head: (key: string) => Effect.Effect<Option.Option<R2Object>, R2Error>
	readonly put: {
		(
			key: string,
			value: PutValue,
			options?: R2PutOptions & { readonly onlyIf?: undefined }
		): Effect.Effect<R2Object, R2Error>
		(
			key: string,
			value: PutValue,
			options: R2PutOptions
		): Effect.Effect<R2Object, R2Error | R2PutPreconditionFailed>
	}
	readonly delete: (keys: string | readonly string[]) => Effect.Effect<void, R2Error>
	readonly list: (options?: R2ListOptions) => Stream.Stream<R2Objects, R2Error>
	readonly createMultipartUpload: (
		key: string,
		options?: R2MultipartOptions
	) => Effect.Effect<MultipartUpload, R2Error>
	readonly resumeMultipartUpload: (
		key: string,
		uploadId: string
	) => Effect.Effect<MultipartUpload, R2Error>
}

const uploadPart = Effect.fn('R2Client.uploadPart', { kind: 'client' })(function* (
	upload: R2MultipartUpload,
	partNumber: number,
	value: UploadPartValue,
	options?: R2UploadPartOptions
) {
	yield* Effect.annotateCurrentSpan({
		'r2.key': upload.key,
		'r2.upload_id': upload.uploadId,
		'r2.part_number': partNumber,
	})

	return yield* Effect.tryPromise({
		try: () => upload.uploadPart(partNumber, value, options),
		catch: toR2Error({
			method: 'uploadPart',
			key: upload.key,
			uploadId: upload.uploadId,
			partNumber,
		}),
	})
})

const abortUpload = Effect.fn('R2Client.abortMultipartUpload', { kind: 'client' })(function* (
	upload: R2MultipartUpload
) {
	yield* Effect.annotateCurrentSpan({ 'r2.key': upload.key, 'r2.upload_id': upload.uploadId })

	yield* Effect.tryPromise({
		try: () => upload.abort(),
		catch: toR2Error({
			method: 'abortMultipartUpload',
			key: upload.key,
			uploadId: upload.uploadId,
		}),
	})
})

const completeUpload = Effect.fn('R2Client.completeMultipartUpload', { kind: 'client' })(function* (
	upload: R2MultipartUpload,
	parts: readonly R2UploadedPart[]
) {
	yield* Effect.annotateCurrentSpan({ 'r2.key': upload.key, 'r2.upload_id': upload.uploadId })

	return yield* Effect.tryPromise({
		try: () => upload.complete([...parts]),
		catch: toR2Error({
			method: 'completeMultipartUpload',
			key: upload.key,
			uploadId: upload.uploadId,
		}),
	})
})

const wrapUpload = (upload: R2MultipartUpload): MultipartUpload => ({
	key: upload.key,
	uploadId: upload.uploadId,
	uploadPart: (partNumber, value, options) => uploadPart(upload, partNumber, value, options),
	abort: abortUpload(upload),
	complete: (parts) => completeUpload(upload, parts),
})

export const make = (bucket: R2Bucket): R2Client => {
	const getObject = Effect.fn('R2Client.get', { kind: 'client' })(function* (
		key: string,
		options?: R2GetOptions
	) {
		yield* Effect.annotateCurrentSpan('r2.key', key)

		const onlyIf = options?.onlyIf
		if (onlyIf === undefined) {
			const object = yield* Effect.tryPromise({
				try: () => bucket.get(key, options),
				catch: toR2Error({ method: 'get', key }),
			})
			return Option.fromNullOr(object)
		}

		yield* Effect.annotateCurrentSpan('r2.only_if', true)
		const object = yield* Effect.tryPromise({
			try: () => bucket.get(key, { ...options, onlyIf }),
			catch: toR2Error({ method: 'get', key }),
		})
		if (object === null) {
			return Option.none()
		}

		// `body` is a prototype getter that only a GetResult has; a failed precondition returns a HeadResult.
		if (!('body' in object)) {
			return yield* new R2PreconditionFailed({ method: 'get', key, object })
		}

		return Option.some(object)
	})

	function get(
		key: string,
		options?: R2GetOptions & { readonly onlyIf?: undefined }
	): Effect.Effect<Option.Option<R2ObjectBody>, R2Error>
	function get(
		key: string,
		options: R2GetOptions
	): Effect.Effect<Option.Option<R2ObjectBody>, R2Error | R2GetPreconditionFailed>
	function get(
		key: string,
		options?: R2GetOptions
	): Effect.Effect<Option.Option<R2ObjectBody>, R2Error | R2PreconditionFailed> {
		return getObject(key, options)
	}

	const head = Effect.fn('R2Client.head', { kind: 'client' })(function* (key: string) {
		yield* Effect.annotateCurrentSpan('r2.key', key)

		const object = yield* Effect.tryPromise({
			try: () => bucket.head(key),
			catch: toR2Error({ method: 'head', key }),
		})
		return Option.fromNullOr(object)
	})

	const putObject = Effect.fn('R2Client.put', { kind: 'client' })(function* (
		key: string,
		value: PutValue,
		options?: R2PutOptions
	) {
		yield* Effect.annotateCurrentSpan('r2.key', key)

		const onlyIf = options?.onlyIf
		if (onlyIf === undefined) {
			return yield* Effect.tryPromise({
				try: () => bucket.put(key, value, options),
				catch: toR2Error({ method: 'put', key }),
			})
		}

		yield* Effect.annotateCurrentSpan('r2.only_if', true)
		const object = yield* Effect.tryPromise({
			try: () => bucket.put(key, value, { ...options, onlyIf }),
			catch: toR2Error({ method: 'put', key }),
		})
		if (object === null) {
			return yield* new R2PreconditionFailed({ method: 'put', key, object: undefined })
		}

		return object
	})

	function put(
		key: string,
		value: PutValue,
		options?: R2PutOptions & { readonly onlyIf?: undefined }
	): Effect.Effect<R2Object, R2Error>
	function put(
		key: string,
		value: PutValue,
		options: R2PutOptions
	): Effect.Effect<R2Object, R2Error | R2PutPreconditionFailed>
	function put(
		key: string,
		value: PutValue,
		options?: R2PutOptions
	): Effect.Effect<R2Object, R2Error | R2PreconditionFailed> {
		return putObject(key, value, options)
	}

	const remove = Effect.fn('R2Client.delete', { kind: 'client' })(function* (
		keys: string | readonly string[]
	) {
		const key = typeof keys === 'string' ? keys : undefined
		yield* Effect.annotateCurrentSpan(
			key === undefined ? { 'r2.keys.count': keys.length } : { 'r2.key': key }
		)

		yield* Effect.tryPromise({
			try: () => bucket.delete(typeof keys === 'string' ? keys : [...keys]),
			catch: toR2Error({ method: 'delete', key }),
		})
	})

	const listPage = Effect.fn('R2Client.list', { kind: 'client' })(function* (
		options: R2ListOptions
	) {
		yield* Effect.annotateCurrentSpan({
			'r2.prefix': options.prefix ?? '',
			'r2.cursor': options.cursor ?? '',
			'r2.delimiter': options.delimiter ?? '',
			'r2.start_after': options.startAfter ?? '',
		})

		return yield* Effect.tryPromise({
			try: () => bucket.list(options),
			catch: toR2Error({ method: 'list' }),
		})
	})

	const createMultipartUpload = Effect.fn('R2Client.createMultipartUpload', { kind: 'client' })(
		function* (key: string, options?: R2MultipartOptions) {
			yield* Effect.annotateCurrentSpan('r2.key', key)

			const upload = yield* Effect.tryPromise({
				try: () => bucket.createMultipartUpload(key, options),
				catch: toR2Error({ method: 'createMultipartUpload', key }),
			})
			return wrapUpload(upload)
		}
	)

	const resumeMultipartUpload = Effect.fn('R2Client.resumeMultipartUpload', { kind: 'client' })(
		function* (key: string, uploadId: string) {
			yield* Effect.annotateCurrentSpan({ 'r2.key': key, 'r2.upload_id': uploadId })

			const upload = yield* Effect.try({
				try: () => bucket.resumeMultipartUpload(key, uploadId),
				catch: toR2Error({ method: 'resumeMultipartUpload', key, uploadId }),
			})
			return wrapUpload(upload)
		}
	)

	return {
		get,
		head,
		put,
		delete: remove,
		list: (options) =>
			Stream.paginate<string | undefined, R2Objects, R2Error>(options?.cursor, (cursor) =>
				listPage({ ...options, cursor }).pipe(
					Effect.map(
						(page) => [[page], page.truncated ? Option.some(page.cursor) : Option.none()] as const
					)
				)
			),
		createMultipartUpload,
		resumeMultipartUpload,
	}
}
