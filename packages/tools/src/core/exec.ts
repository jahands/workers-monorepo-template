import { constants } from 'node:os'
import * as Console from 'effect/Console'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Redacted from 'effect/Redacted'
import * as Stream from 'effect/Stream'

import { CommandFailedError } from './cli-error'

const DEFAULT_FORCE_KILL_AFTER = Duration.seconds(5)

export type EnvRecord = Readonly<Record<string, string | Redacted.Redacted<string> | undefined>>

export interface BaseExecOptions {
	readonly cwd?: string | undefined
	readonly env?: EnvRecord | undefined
	readonly nothrow?: boolean | undefined
	readonly killSignal?: ChildProcess.Signal | undefined
	readonly forceKillAfter?: Duration.Input | undefined
}

export interface InheritExecOptions extends BaseExecOptions {
	readonly verbose?: boolean | undefined
	readonly stdin?: 'inherit' | 'ignore' | undefined
}

export interface CaptureExecOptions extends BaseExecOptions {
	readonly stdin?: 'inherit' | 'ignore' | undefined
	readonly input?: string | Uint8Array | undefined
	readonly stdout?: 'pipe' | 'inherit' | undefined
	readonly teeStderr?: boolean | undefined
	readonly timeout?: Duration.Input | undefined
	readonly verbose?: boolean | undefined
}

export interface PrefixedExecOptions extends BaseExecOptions {
	readonly prefix: string
	readonly groupOutput?: boolean | undefined
	readonly verbose?: boolean | undefined
}

export interface CaptureResult {
	readonly stdout: string
	readonly stderr: string
	readonly exitCode: number
	readonly signal?: ChildProcess.Signal | undefined
}

function unwrapEnv(env: EnvRecord | undefined): Record<string, string | undefined> | undefined {
	if (!env) {
		return undefined
	}
	const out: Record<string, string | undefined> = {}
	for (const [key, value] of Object.entries(env)) {
		out[key] = Redacted.isRedacted(value) ? Redacted.value(value) : value
	}
	return out
}

function formatArg(arg: string): string {
	return /[\s"'\\$`]/.test(arg) ? JSON.stringify(arg) : arg
}

export function formatCommand(command: string, args: readonly string[]): string {
	return args.length === 0 ? command : `${command} ${args.map(formatArg).join(' ')}`
}

function signalExitCode(signal: ChildProcess.Signal): number {
	const num = (constants.signals as Record<string, number | undefined>)[signal]
	return num !== undefined ? 128 + num : 1
}

function resolveExitStatus(status: ChildProcessSpawner.ExitStatus): {
	readonly exitCode: number
	readonly signal?: ChildProcess.Signal | undefined
} {
	if (status._tag === 'Exited') {
		return { exitCode: Number(status.code) }
	}
	return { exitCode: signalExitCode(status.signal), signal: status.signal }
}

export const execInherit = Effect.fnUntraced(function* (
	command: string,
	args: readonly string[] = [],
	options?: InheritExecOptions
): Effect.fn.Return<number, CommandFailedError, ChildProcessSpawner.ChildProcessSpawner> {
	const display = formatCommand(command, args)
	if (options?.verbose) {
		yield* Console.error(`$ ${display}`)
	}

	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const resolvedEnv = unwrapEnv(options?.env)
	const stdinMode = options?.stdin ?? 'inherit'

	const status = yield* Effect.scoped(
		Effect.gen(function* () {
			const handle = yield* spawner.spawn(
				ChildProcess.make(command, args, {
					cwd: options?.cwd,
					env: resolvedEnv,
					extendEnv: resolvedEnv !== undefined ? true : undefined,
					detached: false,
					stdin: stdinMode,
					stdout: 'inherit',
					stderr: 'inherit',
					killSignal: options?.killSignal ?? (stdinMode === 'inherit' ? 'SIGINT' : 'SIGTERM'),
					forceKillAfter: options?.forceKillAfter ?? DEFAULT_FORCE_KILL_AFTER,
				})
			)
			return yield* handle.exitStatus
		})
	).pipe(
		Effect.catchTag('PlatformError', (cause) =>
			Effect.fail(
				new CommandFailedError({
					command: display,
					exitCode: 1,
					inherited: false,
					cause,
				})
			)
		)
	)

	const { exitCode, signal } = resolveExitStatus(status)
	if (exitCode !== 0 && !options?.nothrow) {
		return yield* new CommandFailedError({
			command: display,
			exitCode,
			signal,
			inherited: true,
		})
	}
	return exitCode
})

function resolveStdinMode(
	options: CaptureExecOptions | undefined
): 'inherit' | 'ignore' | Stream.Stream<Uint8Array> {
	if (options?.input !== undefined) {
		const bytes =
			typeof options.input === 'string' ? new TextEncoder().encode(options.input) : options.input
		return Stream.make(bytes)
	}
	return options?.stdin ?? 'ignore'
}

export const execCapture = Effect.fnUntraced(function* (
	command: string,
	args: readonly string[] = [],
	options?: CaptureExecOptions
): Effect.fn.Return<CaptureResult, CommandFailedError, ChildProcessSpawner.ChildProcessSpawner> {
	const display = formatCommand(command, args)
	if (options?.verbose) {
		yield* Console.error(`$ ${display}`)
	}

	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const resolvedEnv = unwrapEnv(options?.env)
	const stdinMode = resolveStdinMode(options)
	const stdoutMode = options?.stdout ?? 'pipe'
	const killSignal = options?.killSignal ?? 'SIGTERM'
	const forceKillAfter = options?.forceKillAfter ?? DEFAULT_FORCE_KILL_AFTER

	const run = Effect.scoped(
		Effect.gen(function* () {
			const handle = yield* spawner.spawn(
				ChildProcess.make(command, args, {
					cwd: options?.cwd,
					env: resolvedEnv,
					extendEnv: resolvedEnv !== undefined ? true : undefined,
					detached: stdinMode === 'inherit' ? false : undefined,
					stdin: stdinMode,
					stdout: stdoutMode,
					stderr: 'pipe',
					killSignal,
					forceKillAfter,
				})
			)

			const readStdout =
				stdoutMode === 'inherit'
					? Effect.succeed('')
					: Stream.mkString(Stream.decodeText(handle.stdout))

			const readStderr = options?.teeStderr
				? Effect.gen(function* () {
						const decoder = new TextDecoder()
						let collected = ''
						yield* Stream.runForEach(handle.stderr, (chunk) =>
							Effect.sync(() => {
								process.stderr.write(chunk)
								collected += decoder.decode(chunk, { stream: true })
							})
						)
						collected += decoder.decode()
						return collected
					})
				: Stream.mkString(Stream.decodeText(handle.stderr))

			const [stdout, stderr, status] = yield* Effect.all(
				[readStdout, readStderr, handle.exitStatus],
				{ concurrency: 'unbounded' }
			)

			const { exitCode, signal } = resolveExitStatus(status)
			return { stdout, stderr, exitCode, signal } satisfies CaptureResult
		})
	).pipe(
		Effect.catchTag('PlatformError', (cause) =>
			Effect.fail(
				new CommandFailedError({
					command: display,
					exitCode: 1,
					inherited: false,
					cause,
				})
			)
		)
	)

	const result =
		options?.timeout === undefined
			? yield* run
			: yield* Effect.timeoutOption(run, options.timeout).pipe(
					Effect.flatMap(
						Option.match({
							onNone: () =>
								options.nothrow
									? Effect.succeed<CaptureResult>({
											stdout: '',
											stderr: '',
											exitCode: 124,
											signal: killSignal,
										})
									: Effect.fail(
											new CommandFailedError({
												command: display,
												exitCode: 124,
												signal: killSignal,
												timedOut: true,
												inherited: false,
											})
										),
							onSome: Effect.succeed,
						})
					)
				)

	if (result.exitCode !== 0 && !options?.nothrow) {
		return yield* new CommandFailedError({
			command: display,
			exitCode: result.exitCode,
			signal: result.signal,
			stdout: result.stdout,
			stderr: result.stderr,
			inherited: false,
		})
	}
	return result
})

// Splits only on `\n` so `\r` progress output is preserved intact.
export const execPrefixed = Effect.fnUntraced(function* (
	command: string,
	args: readonly string[],
	options: PrefixedExecOptions
): Effect.fn.Return<number, CommandFailedError, ChildProcessSpawner.ChildProcessSpawner> {
	const display = formatCommand(command, args)
	if (options.verbose) {
		yield* Console.error(`$ ${display}`)
	}

	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const resolvedEnv = unwrapEnv(options.env)
	const buffered: string[] = []
	let remainder = ''

	const emitLine = (line: string) => {
		const formatted = `${options.prefix}${line}`
		if (options.groupOutput) {
			buffered.push(formatted)
			return Effect.void
		}
		return Console.log(formatted)
	}

	const status = yield* Effect.scoped(
		Effect.gen(function* () {
			const handle = yield* spawner.spawn(
				ChildProcess.make(command, args, {
					cwd: options.cwd,
					env: resolvedEnv,
					extendEnv: resolvedEnv !== undefined ? true : undefined,
					stdin: 'ignore',
					stdout: 'pipe',
					stderr: 'pipe',
					killSignal: options.killSignal ?? 'SIGTERM',
					forceKillAfter: options.forceKillAfter ?? DEFAULT_FORCE_KILL_AFTER,
				})
			)

			const consume = handle.all.pipe(
				Stream.decodeText(),
				Stream.runForEach((chunk) =>
					Effect.gen(function* () {
						remainder += chunk
						let idx = remainder.indexOf('\n')
						while (idx !== -1) {
							const line = remainder.slice(0, idx)
							remainder = remainder.slice(idx + 1)
							yield* emitLine(line)
							idx = remainder.indexOf('\n')
						}
					})
				)
			)

			const [, exitStatus] = yield* Effect.all([consume, handle.exitStatus], {
				concurrency: 'unbounded',
			})
			if (remainder.length > 0) {
				yield* emitLine(remainder)
			}
			if (options.groupOutput && buffered.length > 0) {
				yield* Console.log(buffered.join('\n'))
			}
			return exitStatus
		})
	).pipe(
		Effect.catchTag('PlatformError', (cause) =>
			Effect.fail(
				new CommandFailedError({
					command: display,
					exitCode: 1,
					inherited: false,
					cause,
				})
			)
		)
	)

	const { exitCode, signal } = resolveExitStatus(status)
	if (exitCode !== 0 && !options.nothrow) {
		return yield* new CommandFailedError({
			command: display,
			exitCode,
			signal,
			inherited: true,
		})
	}
	return exitCode
})
