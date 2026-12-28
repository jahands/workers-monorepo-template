import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'

import { ansi } from '../core/ansi'
import { ProcessExitError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { SHFMT_SKIPPED_EXIT_CODE } from '../core/process'

import type * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import type { CommandFailedError } from '../core/cli-error'

type Mode = 'write' | 'diff'

const shebangPattern = '^#!.*\\b(sh|bash|zsh|fish|dash|ksh|csh)\\b'

const skipIfUnavailableFlag = Flag.Boolean('skip-if-unavailable').pipe(
	Flag.withDescription(
		'Only run if shfmt and ripgrep are available, otherwise skip with a warning.'
	),
	Flag.withDefault(false)
)

const runShfmtForGlob = Effect.fnUntraced(function* (
	glob: string,
	mode: Mode,
	allowEmpty: boolean
): Effect.fn.Return<void, CommandFailedError, ChildProcessSpawner.ChildProcessSpawner> {
	const rgRes = yield* execCapture(
		'rg',
		['--files-with-matches', shebangPattern, '-g', glob, '.'],
		{ nothrow: allowEmpty }
	)

	if (rgRes.exitCode !== 0) {
		return
	}

	const files = rgRes.stdout
		.trim()
		.split('\n')
		.filter((file) => file.length > 0)
	if (files.length === 0) {
		return
	}

	yield* execInherit('shfmt', ['--case-indent', `--${mode}`, ...files])
})

const runShfmt = Effect.fnUntraced(function* (mode: Mode) {
	yield* Effect.all([runShfmtForGlob('!*.*', mode, false), runShfmtForGlob('*.sh', mode, true)], {
		concurrency: 2,
	})
})

const checkShfmtAvailable = Effect.fnUntraced(function* (
	skipIfUnavailable: boolean,
	mode: Mode
): Effect.fn.Return<
	void,
	ProcessExitError | CommandFailedError,
	ChildProcessSpawner.ChildProcessSpawner
> {
	const [shfmtWhich, rgWhich] = yield* Effect.all(
		[
			execCapture('which', ['shfmt'], { nothrow: true }),
			execCapture('which', ['rg'], { nothrow: true }),
		],
		{ concurrency: 2 }
	)

	const missing: string[] = []
	if (shfmtWhich.exitCode !== 0) {
		missing.push('shfmt')
	}

	if (rgWhich.exitCode !== 0) {
		missing.push('rg (ripgrep)')
	}

	if (missing.length > 0) {
		const missingStr = `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} unavailable`

		if (skipIfUnavailable) {
			yield* Console.log(ansi.yellow(`warning: ${missingStr}, skipping shell formatting`))
			return yield* new ProcessExitError({ exitCode: SHFMT_SKIPPED_EXIT_CODE })
		}

		const action = mode === 'write' ? 'fix' : 'check'
		yield* Console.log(ansi.red(`error: ${missingStr}, unable to ${action} shell formatting`))
		return yield* new ProcessExitError({ exitCode: 1 })
	}
})

const shfmtFixCmd = Command.make(
	'fix',
	{ skipIfUnavailable: skipIfUnavailableFlag },
	Effect.fnUntraced(function* ({ skipIfUnavailable }) {
		const mode: Mode = 'write'
		yield* checkShfmtAvailable(skipIfUnavailable, mode)
		yield* runShfmt(mode)
	})
).pipe(Command.withDescription('Format shell scripts with shfmt'))

const shfmtCheckCmd = Command.make(
	'check',
	{ skipIfUnavailable: skipIfUnavailableFlag },
	Effect.fnUntraced(function* ({ skipIfUnavailable }) {
		const mode: Mode = 'diff'
		yield* checkShfmtAvailable(skipIfUnavailable, mode)
		yield* runShfmt(mode)
	})
).pipe(Command.withDescription('Check shell scripts with shfmt'))

export const shfmtCmd = Command.make('shfmt').pipe(
	Command.withDescription('Format shell scripts with shfmt'),
	Command.withSubcommands([shfmtFixCmd, shfmtCheckCmd])
)
