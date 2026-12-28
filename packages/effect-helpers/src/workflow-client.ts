import { Effect, Match, Option, Schema, Stream } from 'effect'

const ReasonFields = {
	code: Schema.optional(Schema.String),
	message: Schema.String,
	cause: Schema.Defect(),
} satisfies Schema.Struct.Fields

export class InstanceNotFoundError extends Schema.TaggedError<InstanceNotFoundError>(
	'@repo/effect-helpers/WorkflowError/InstanceNotFoundError'
)('InstanceNotFoundError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InstanceAlreadyExistsError extends Schema.TaggedError<InstanceAlreadyExistsError>(
	'@repo/effect-helpers/WorkflowError/InstanceAlreadyExistsError'
)('InstanceAlreadyExistsError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>(
	'@repo/effect-helpers/WorkflowError/InvalidRequestError'
)('InvalidRequestError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export class NetworkError extends Schema.TaggedError<NetworkError>(
	'@repo/effect-helpers/WorkflowError/NetworkError'
)('NetworkError', ReasonFields) {
	get isRetryable(): boolean {
		return true
	}
}

export class UnknownError extends Schema.TaggedError<UnknownError>(
	'@repo/effect-helpers/WorkflowError/UnknownError'
)('UnknownError', ReasonFields) {
	get isRetryable(): boolean {
		return false
	}
}

export type WorkflowErrorReason =
	| InstanceNotFoundError
	| InstanceAlreadyExistsError
	| InvalidRequestError
	| NetworkError
	| UnknownError

export const WorkflowErrorReason = Schema.Union([
	InstanceNotFoundError,
	InstanceAlreadyExistsError,
	InvalidRequestError,
	NetworkError,
	UnknownError,
])

export class WorkflowError extends Schema.TaggedError<WorkflowError>(
	'@repo/effect-helpers/WorkflowError'
)('WorkflowError', {
	method: Schema.Literals([
		'create',
		'createBatch',
		'get',
		'deleteBatch',
		'pause',
		'resume',
		'terminate',
		'restart',
		'delete',
		'status',
		'sendEvent',
		'subscribe',
	]),
	workflow: Schema.String,
	instanceId: Schema.optional(Schema.String),
	reason: WorkflowErrorReason,
}) {
	override readonly cause = this.reason

	override get message(): string {
		const target = this.instanceId === undefined ? '' : ` instance ${this.instanceId}`
		return `Workflow ${this.workflow} ${this.method} failed${target}: ${this.reason.message}`
	}

	get isRetryable(): boolean {
		return this.reason.isRetryable
	}
}

const codedMessage = /^\(([\w.]+)\) (.*)$/s
const bareCode = /^instance\.\w+$/

const toWorkflowError =
	(target: Pick<WorkflowError, 'method' | 'workflow' | 'instanceId'>) => (cause: unknown) => {
		// An error thrown across RPC carries its class name in the message (`WorkflowError: ...`).
		const text = (cause instanceof Error ? cause.message : String(cause)).replace(
			/^WorkflowError: /,
			''
		)
		const [, coded, message = text] = text.match(codedMessage) ?? []
		const code = coded ?? (bareCode.test(text) ? text : undefined)

		const reason = Match.value({ code, message, cause }).pipe(
			Match.when({ code: 'instance.not_found' }, (props) => new InstanceNotFoundError(props)),
			Match.when(
				{ code: 'instance.already_exists' },
				(props) => new InstanceAlreadyExistsError(props)
			),
			Match.when(
				{
					code: (c) =>
						c === 'instance.invalid_id' ||
						c === 'body' ||
						c?.startsWith('instance.cannot_') === true,
				},
				(props) => new InvalidRequestError(props)
			),
			Match.when(
				{ message: 'Workflow instance has invalid id' },
				(props) => new InvalidRequestError(props)
			),
			Match.when({ cause: Match.instanceOf(TypeError) }, (props) => new InvalidRequestError(props)),
			Match.when({ cause: { retryable: true } }, (props) => new NetworkError(props)),
			Match.orElse((props) => new UnknownError(props))
		)

		return new WorkflowError({ ...target, reason })
	}

export interface SendEventOptions {
	readonly type: string
	readonly payload: unknown
}

export interface Instance {
	readonly id: string
	readonly pause: Effect.Effect<void, WorkflowError>
	readonly resume: Effect.Effect<void, WorkflowError>
	readonly terminate: (
		options?: WorkflowInstanceTerminateOptions
	) => Effect.Effect<void, WorkflowError>
	readonly restart: (options?: WorkflowInstanceRestartOptions) => Effect.Effect<void, WorkflowError>
	readonly delete: Effect.Effect<void, WorkflowError>
	readonly status: Effect.Effect<InstanceStatus, WorkflowError>
	readonly sendEvent: (event: SendEventOptions) => Effect.Effect<void, WorkflowError>
	readonly subscribe: (
		options?: WorkflowInstanceSubscribeOptions
	) => Stream.Stream<WorkflowInstanceEvent, WorkflowError>
}

export interface BatchCreateResult {
	readonly created: Instance[]
	readonly errors: WorkflowBatchCreateResult['errors']
}

export interface WorkflowClient<Params = unknown> {
	readonly create: (
		options?: WorkflowInstanceCreateOptions<Params>
	) => Effect.Effect<Instance, WorkflowError>
	readonly createBatch: (
		options: WorkflowBatchCreateOptions<Params>
	) => Effect.Effect<BatchCreateResult, WorkflowError>
	readonly get: (id: string) => Effect.Effect<Option.Option<Instance>, WorkflowError>
	readonly deleteBatch: (
		instanceIds: readonly string[]
	) => Effect.Effect<WorkflowBatchDeleteResult, WorkflowError>
}

type InstanceMethod =
	| 'pause'
	| 'resume'
	| 'terminate'
	| 'restart'
	| 'delete'
	| 'status'
	| 'sendEvent'

const callInstance = <A>(
	workflow: string,
	instance: WorkflowInstance,
	method: InstanceMethod,
	call: () => Promise<A>
): Effect.Effect<A, WorkflowError> =>
	Effect.tryPromise({
		try: call,
		catch: toWorkflowError({ method, workflow, instanceId: instance.id }),
	}).pipe(
		Effect.withSpan(`WorkflowClient.${method}`, {
			kind: 'client',
			attributes: { 'workflow.name': workflow, 'workflow.instance_id': instance.id },
		})
	)

const subscribe = (
	workflow: string,
	instance: WorkflowInstance,
	options?: WorkflowInstanceSubscribeOptions
): Stream.Stream<WorkflowInstanceEvent, WorkflowError> => {
	const target = {
		method: 'subscribe',
		workflow,
		instanceId: instance.id,
	} satisfies Pick<WorkflowError, 'method' | 'workflow' | 'instanceId'>

	return Stream.unwrap(
		// @effect-diagnostics-next-line acquireReleaseDisposable:off
		Effect.acquireRelease(
			Effect.tryPromise({
				try: () => instance.subscribe(options),
				catch: toWorkflowError(target),
			}).pipe(
				Effect.withSpan('WorkflowClient.subscribe', {
					kind: 'client',
					attributes: { 'workflow.name': workflow, 'workflow.instance_id': instance.id },
				})
			),
			(subscription) => Effect.sync(() => subscription[Symbol.dispose]())
		).pipe(
			Effect.map((subscription) =>
				Stream.paginate<undefined, WorkflowInstanceEvent, WorkflowError>(undefined, () =>
					Effect.tryPromise({
						try: () => subscription.next(),
						catch: toWorkflowError(target),
					}).pipe(
						Effect.map((next) =>
							next.done === true
								? ([[], Option.none()] as const)
								: ([[next.value], Option.some(undefined)] as const)
						)
					)
				)
			)
		)
	)
}

const wrapInstance = (workflow: string, instance: WorkflowInstance): Instance => ({
	id: instance.id,
	pause: callInstance(workflow, instance, 'pause', () => instance.pause()),
	resume: callInstance(workflow, instance, 'resume', () => instance.resume()),
	terminate: (options) =>
		callInstance(workflow, instance, 'terminate', () => instance.terminate(options)),
	restart: (options) =>
		callInstance(workflow, instance, 'restart', () => instance.restart(options)),
	delete: callInstance(workflow, instance, 'delete', () => instance.delete()),
	status: callInstance(workflow, instance, 'status', () => instance.status()),
	sendEvent: (event) =>
		callInstance(workflow, instance, 'sendEvent', () =>
			instance.sendEvent({ type: event.type, payload: event.payload })
		),
	subscribe: (options) => subscribe(workflow, instance, options),
})

export const make = <Params = unknown>(
	workflow: Workflow<Params>,
	name: string
): WorkflowClient<Params> => {
	const create = Effect.fn('WorkflowClient.create', { kind: 'client' })(function* (
		options?: WorkflowInstanceCreateOptions<Params>
	) {
		yield* Effect.annotateCurrentSpan({
			'workflow.name': name,
			'workflow.instance_id': options?.id ?? '',
		})

		const instance = yield* Effect.tryPromise({
			try: () => workflow.create(options),
			catch: toWorkflowError({ method: 'create', workflow: name, instanceId: options?.id }),
		})
		return wrapInstance(name, instance)
	})

	const createBatch = Effect.fn('WorkflowClient.createBatch', { kind: 'client' })(function* (
		options: WorkflowBatchCreateOptions<Params>
	) {
		yield* Effect.annotateCurrentSpan({
			'workflow.name': name,
			'workflow.batch.count': options.instances?.length ?? options.count ?? 0,
		})

		const result = yield* Effect.tryPromise({
			try: () => workflow.createBatch(options),
			catch: toWorkflowError({ method: 'createBatch', workflow: name }),
		})
		return {
			created: result.created.map((instance) => wrapInstance(name, instance)),
			errors: result.errors,
		} satisfies BatchCreateResult
	})

	const get = Effect.fn('WorkflowClient.get', { kind: 'client' })(function* (id: string) {
		yield* Effect.annotateCurrentSpan({ 'workflow.name': name, 'workflow.instance_id': id })

		return yield* Effect.tryPromise({
			try: () => workflow.get(id),
			catch: toWorkflowError({ method: 'get', workflow: name, instanceId: id }),
		}).pipe(
			Effect.map((instance) => Option.some(wrapInstance(name, instance))),
			Effect.catchReason('WorkflowError', 'InstanceNotFoundError', () => Effect.succeedNone)
		)
	})

	const deleteBatch = Effect.fn('WorkflowClient.deleteBatch', { kind: 'client' })(function* (
		instanceIds: readonly string[]
	) {
		yield* Effect.annotateCurrentSpan({
			'workflow.name': name,
			'workflow.batch.count': instanceIds.length,
		})

		return yield* Effect.tryPromise({
			try: () => workflow.deleteBatch([...instanceIds]),
			catch: toWorkflowError({ method: 'deleteBatch', workflow: name }),
		})
	})

	return { create, createBatch, get, deleteBatch }
}
