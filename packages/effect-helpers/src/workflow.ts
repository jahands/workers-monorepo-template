// @effect-diagnostics anyUnknownInErrorContext:off
import { WorkflowEntrypoint } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import {
	Cause,
	Context,
	Effect,
	ErrorReporter,
	FiberSet,
	Option,
	Predicate,
	Schema,
	Scope,
	Tracer,
} from 'effect'

import { Invocation, makeInvocationRunner } from './invocation'
import { WorkerEnv, WorkerExecutionContext } from './services'

import type {
	WorkflowDelayDuration,
	WorkflowDelayFunction,
	WorkflowEvent,
	WorkflowRollbackContext,
	WorkflowSleepDuration,
	WorkflowStep,
	WorkflowStepConfig,
	WorkflowStepContext,
	WorkflowStepEvent,
	WorkflowStepRollbackConfig,
	WorkflowStepRollbackOptions,
	WorkflowTimeoutDuration,
} from 'cloudflare:workers'
import type { Layer } from 'effect'
import type { HandlerOptions, InvocationInfo, InvocationServices } from './invocation'
import type { WorkerConfig } from './services'

export class WorkflowStepAttempt extends Context.Service<
	WorkflowStepAttempt,
	WorkflowStepContext<WorkflowDelayDuration | number | WorkflowDelayFunction>
>()('@repo/effect-helpers/workflow/WorkflowStepAttempt') {}

export interface WorkflowStepOptions<A, RR = never> extends WorkflowStepConfig {
	readonly rollback?: (context: WorkflowRollbackContext<A>) => Effect.Effect<void, unknown, RR>
	readonly rollbackConfig?: WorkflowStepRollbackConfig
}

type StepServices<R> = Exclude<R, Scope.Scope | WorkflowStepAttempt>

export class WorkflowSteps extends Context.Service<
	WorkflowSteps,
	{
		do<A extends Rpc.Serializable<A>, E, R>(
			name: string,
			effect: Effect.Effect<A, E, R>
		): Effect.Effect<A, never, StepServices<R>>
		do<A extends Rpc.Serializable<A>, E, R, RR = never>(
			name: string,
			options: WorkflowStepOptions<A, RR> & {
				readonly success?: undefined
				readonly error?: undefined
			},
			effect: Effect.Effect<A, E, R>
		): Effect.Effect<A, never, StepServices<R> | RR>
		do<S extends Schema.Top, E, R, RR = never>(
			name: string,
			options: WorkflowStepOptions<S['Type'], RR> & {
				readonly success: S
				readonly error?: undefined
			},
			effect: Effect.Effect<S['Type'], E, R>
		): Effect.Effect<
			S['Type'],
			never,
			StepServices<R> | RR | S['EncodingServices'] | S['DecodingServices']
		>
		do<A extends Rpc.Serializable<A>, ES extends Schema.Top, R, RR = never>(
			name: string,
			options: WorkflowStepOptions<A, RR> & {
				readonly success?: undefined
				readonly error: ES
			},
			effect: Effect.Effect<A, ES['Type'], R>
		): Effect.Effect<
			A,
			ES['Type'],
			StepServices<R> | RR | ES['EncodingServices'] | ES['DecodingServices']
		>
		do<S extends Schema.Top, ES extends Schema.Top, R, RR = never>(
			name: string,
			options: WorkflowStepOptions<S['Type'], RR> & {
				readonly success: S
				readonly error: ES
			},
			effect: Effect.Effect<S['Type'], ES['Type'], R>
		): Effect.Effect<
			S['Type'],
			ES['Type'],
			| StepServices<R>
			| RR
			| S['EncodingServices']
			| S['DecodingServices']
			| ES['EncodingServices']
			| ES['DecodingServices']
		>
		sleep(name: string, duration: WorkflowSleepDuration): Effect.Effect<void>
		sleepUntil(name: string, timestamp: Date | number): Effect.Effect<void>
		waitForEvent<S extends Schema.Top>(
			name: string,
			options: {
				readonly type: string
				readonly timeout?: WorkflowTimeoutDuration | number
				readonly payload: S
			}
		): Effect.Effect<WorkflowStepEvent<S['Type']>, Schema.SchemaError, S['DecodingServices']>
	}
>()('@repo/effect-helpers/workflow/WorkflowSteps') {}

type AnySchema = Schema.Codec<unknown, unknown, unknown, unknown>

interface AnyStepOptions extends WorkflowStepOptions<unknown, unknown> {
	readonly success?: AnySchema
	readonly error?: AnySchema
}

const failureMarker = '\n@repo/effect-helpers/WorkflowSteps/failure:'

// Drops options set to `undefined`, which would replace Cloudflare's defaults.
function definedOptions<O extends object>(options: O): O {
	return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as O
}

const toStepError = Effect.fnUntraced(function* (
	cause: Cause.Cause<unknown>,
	error: AnySchema | undefined
) {
	if (Cause.hasInterruptsOnly(cause)) {
		return Cause.squash(cause)
	}

	const summary = Cause.prettyErrors(cause).map(String).join('\n')
	const failure = Cause.findErrorOption(cause)
	if (Cause.hasDies(cause) || Option.isNone(failure)) {
		return new NonRetryableError(summary)
	}

	const encoded =
		error === undefined
			? Option.none<string>()
			: yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.toCodecJson(error)))(
					failure.value
				).pipe(Effect.option)
	const message = Option.match(encoded, {
		onNone: () => summary,
		onSome: (json) => `${summary}${failureMarker}${json}`,
	})
	return Predicate.hasProperty(failure.value, 'isRetryable') && failure.value.isRetryable === false
		? new NonRetryableError(message)
		: new Error(message)
})

// Workflows prefix the message of a NonRetryableError with its name when it crosses RPC.
const nonRetryablePrefix = /^NonRetryableError:?\s*/

function fromStepError(rejection: unknown, error: AnySchema | undefined) {
	const message = Predicate.hasProperty(rejection, 'message') ? rejection.message : undefined
	if (!Predicate.isString(message)) {
		return Effect.die(rejection)
	}

	const nonRetryable =
		(Predicate.hasProperty(rejection, 'name') && rejection.name === 'NonRetryableError') ||
		nonRetryablePrefix.test(message)
	// Throwing a NonRetryableError from run() aborts Miniflare before its errored status is stored.
	const defect = nonRetryable ? new Error(message.replace(nonRetryablePrefix, '')) : rejection
	const start = message.lastIndexOf(failureMarker)
	if (error === undefined || start === -1) {
		return Effect.die(defect)
	}

	return Schema.decodeEffect(Schema.fromJsonString(Schema.toCodecJson(error)))(
		message.slice(start + failureMarker.length)
	).pipe(
		Effect.matchEffect({
			onFailure: () => Effect.die(defect),
			onSuccess: (decoded) => Effect.fail(decoded),
		})
	)
}

interface StepsRun {
	readonly step: WorkflowStep
	readonly className: string
	readonly rollback: (stepName: string, effect: Effect.Effect<void, unknown>) => Promise<void>
}

function makeSteps(run: StepsRun): WorkflowSteps['Service'] {
	const { step, className } = run

	function stepDo(
		name: string,
		...args:
			| readonly [Effect.Effect<Schema.Json, unknown, unknown>]
			| readonly [AnyStepOptions, Effect.Effect<Schema.Json, unknown, unknown>]
	): Effect.Effect<unknown, unknown, unknown> {
		const [options, effect] = args.length === 1 ? [{}, args[0]] : args
		const { success, error, rollback, rollbackConfig, ...config } = options satisfies AnyStepOptions

		return Effect.gen(function* () {
			const invocation = yield* Invocation
			const context = yield* Effect.context<unknown>()
			const runPromise = yield* FiberSet.makeRuntimePromise<unknown, Schema.Json>()

			const attempt = (ctx: WorkflowStepAttempt['Service']) =>
				effect.pipe(
					// @effect-diagnostics-next-line flatMapConditionalToFilterOrFail:off
					Effect.flatMap((value) =>
						success === undefined
							? Effect.succeed(value)
							: Schema.encodeUnknownEffect(Schema.toCodecJson(success))(value).pipe(Effect.orDie)
					),
					Effect.scoped,
					Effect.provideService(WorkflowStepAttempt, ctx),
					Effect.provideService(Invocation, { ...invocation, stepName: name }),
					Effect.tapCause(ErrorReporter.report),
					Effect.withSpan(`${className}.${name}`, {
						kind: 'internal',
						attributes: { 'workflow.step.attempt': ctx.attempt },
					}),
					Effect.catchCause((cause) => toStepError(cause, error).pipe(Effect.flatMap(Effect.die)))
				)

			const rollbackContext = context.pipe(
				Context.omit(
					Scope.Scope,
					Invocation,
					Tracer.ParentSpan,
					Tracer.Tracer,
					WorkerExecutionContext,
					WorkerEnv,
					WorkflowSteps
				)
			)
			const rollbackOptions =
				rollback === undefined
					? undefined
					: definedOptions({
							rollback: (stepContext: WorkflowRollbackContext<Schema.Json>) =>
								run.rollback(
									name,
									Effect.gen(function* () {
										const output =
											success === undefined || stepContext.output === undefined
												? stepContext.output
												: yield* Schema.decodeEffect(Schema.toCodecJson(success))(
														stepContext.output
													).pipe(Effect.orDie)

										yield* rollback({ ...stepContext, output })
									}).pipe(Effect.scoped, Effect.provideContext(rollbackContext))
								),
							rollbackConfig: rollbackConfig && definedOptions(rollbackConfig),
						} satisfies WorkflowStepRollbackOptions<Schema.Json>)

			// @effect-diagnostics-next-line unknownInEffectCatch:off
			const result = yield* Effect.tryPromise({
				try: () => {
					const callback = (ctx: WorkflowStepContext) => runPromise(attempt(ctx))
					return rollbackOptions === undefined
						? step.do(name, definedOptions(config), callback)
						: step.do(name, definedOptions(config), callback, rollbackOptions)
				},
				catch: (rejection) => rejection,
			}).pipe(Effect.catch((rejection) => fromStepError(rejection, error)))

			return success === undefined
				? result
				: yield* Schema.decodeEffect(Schema.toCodecJson(success))(result).pipe(Effect.orDie)
		}).pipe(Effect.scoped)
	}

	return WorkflowSteps.of({
		do: stepDo as unknown as WorkflowSteps['Service']['do'],
		sleep: (name, duration) => Effect.promise(() => step.sleep(name, duration)),
		sleepUntil: (name, timestamp) => Effect.promise(() => step.sleepUntil(name, timestamp)),
		waitForEvent: (name, { payload, ...options }) =>
			Effect.promise(() => step.waitForEvent(name, definedOptions(options))).pipe(
				Effect.flatMap((event) =>
					Schema.decodeEffect(payload)(event.payload).pipe(
						Effect.map((decoded) => ({ ...event, payload: decoded }))
					)
				)
			),
	})
}

export function EffectWorkflow<A, LE, Params, Out, E>(
	appLayer: Layer.Layer<A, LE, WorkerConfig>,
	run: (
		event: WorkflowEvent<Params>
	) => Effect.Effect<
		Out,
		E,
		A | InvocationServices | WorkflowSteps | WorkerEnv | WorkerExecutionContext
	>,
	options: HandlerOptions = {}
) {
	const runner = makeInvocationRunner(appLayer, options)

	return class EffectWorkflowBase extends WorkflowEntrypoint<Cloudflare.Env, Params> {
		override run(event: WorkflowEvent<Params>, step: WorkflowStep): Promise<Out> {
			const className = this.constructor.name
			const context = Context.make(WorkerExecutionContext, this.ctx).pipe(
				Context.add(WorkerEnv, this.env)
			)
			const invocation = {
				handler: 'workflows',
				handlerName: event.workflowName,
				env: this.env,
				waitUntil: (promise: Promise<unknown>) => this.ctx.waitUntil(promise),
			} satisfies Partial<InvocationInfo<never>>

			const steps = makeSteps({
				step,
				className,
				rollback: async (stepName, effect) => {
					let died = false
					await runner(
						{
							...invocation,
							stepName,
							span: { name: `${className}.${stepName}.rollback`, kind: 'internal' },
							context,
						},
						effect.pipe(
							Effect.tapCause((cause) =>
								Effect.sync(() => {
									died = Cause.hasDies(cause)
								})
							)
						)
					).catch((e: unknown) => {
						throw died ? new NonRetryableError(String(e)) : e
					})
				},
			})

			return runner(
				{
					...invocation,
					span: { name: `${className}.run`, kind: 'internal' },
					context: context.pipe(Context.add(WorkflowSteps, steps)),
				},
				run(event)
			)
		}
	}
}
