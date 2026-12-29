import Table from 'cli-table3'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'

import { ansi } from '../core/ansi'
import { ProcessExitError } from '../core/cli-error'
import { execInherit } from '../core/exec'
import { getOutcome, SHFMT_SKIPPED_EXIT_CODE } from '../core/process'
import { resolveRepoRoot } from '../core/repo-paths'

export const fixCmd = Command.make(
	'fix',
	{
		root: Flag.Boolean('root').pipe(
			Flag.withAlias('r'),
			Flag.withDescription('Run fixes from root of repo. Defaults to cwd'),
			Flag.withDefault(false)
		),
		deps: Flag.Boolean('deps').pipe(
			Flag.withAlias('d'),
			Flag.withDescription('Fix dependency versions with syncpack'),
			Flag.withDefault(false)
		),
		lint: Flag.Boolean('lint').pipe(
			Flag.withAlias('l'),
			Flag.withDescription('Fix oxlint issues'),
			Flag.withDefault(false)
		),
		format: Flag.Boolean('format').pipe(
			Flag.withAlias('f'),
			Flag.withDescription(
				'Format code with oxfmt. Also formats shell scripts if shfmt and rg (ripgrep) are available'
			),
			Flag.withDefault(false)
		),
		workersTypes: Flag.Boolean('workers-types').pipe(
			Flag.withAlias('w'),
			Flag.withDescription(
				'Generate Workers runtime types (worker-configuration.d.ts) via wrangler types'
			),
			Flag.withDefault(false)
		),
	},
	Effect.fnUntraced(function* ({ root, deps, lint, format, workersTypes }) {
		const path = yield* Path.Path
		const repoRoot = yield* resolveRepoRoot

		if (!deps && !lint && !format && !workersTypes) {
			deps = true
			lint = true
			format = true
			workersTypes = true
		}

		const cwd = root ? repoRoot : process.cwd()
		const runFromRoot = cwd === repoRoot
		const cwdName = path.basename(cwd)
		const ranFromLabel = runFromRoot ? 'Root' : `cwd (${cwdName})`

		type TableRow = [string, string, string, string]
		const table = new Table({
			head: [
				ansi.whiteBright('Name'),
				ansi.whiteBright('Command'),
				ansi.whiteBright('Outcome'),
				ansi.whiteBright('Ran From'),
			] satisfies TableRow,
		})

		let didErr = false
		function getAndCheckOutcome({
			exitCode,
			skippedCode,
		}: {
			exitCode: number | null
			skippedCode?: number
		}): string {
			if (exitCode !== 0 && exitCode !== skippedCode) {
				didErr = true
			}
			return getOutcome({ exitCode, skippedCode })
		}

		const runFix = (
			bin: string,
			args: readonly string[],
			opts?: { cwd?: string; env?: Record<string, string> }
		) =>
			execInherit(bin, args, {
				cwd: opts?.cwd ?? cwd,
				env: opts?.env,
				verbose: true,
				nothrow: true,
			}).pipe(Effect.orElseSucceed(() => 1))

		if (deps) {
			const exitCode = yield* runFix('run-fix-deps', [], { cwd: repoRoot })
			table.push([
				'deps',
				'run-fix-deps',
				getAndCheckOutcome({ exitCode }),
				'Root',
			] satisfies TableRow)
		}

		if (lint) {
			const exitCode = yield* runFix('run-oxlint', ['--fix'])
			table.push([
				'oxlint',
				'run-oxlint --fix',
				getAndCheckOutcome({ exitCode }),
				ranFromLabel,
			] satisfies TableRow)
		}

		if (workersTypes) {
			const exitCode = yield* runFix('turbo', ['fix:workers-types'])
			table.push([
				'workers types',
				'turbo fix:workers-types',
				getAndCheckOutcome({ exitCode }),
				ranFromLabel,
			] satisfies TableRow)
		}

		if (format) {
			yield* Console.log(ansi.dim('formatting with oxfmt (and shfmt if available)...'))

			const [oxfmtCode, shfmtCode] = yield* Effect.all(
				[
					runFix('runx', ['oxfmt', 'format'], { cwd: repoRoot }),
					runFix('runx', ['shfmt', 'fix', '--skip-if-unavailable'], { cwd: repoRoot }),
				],
				{ concurrency: 2 }
			)

			table.push(
				[
					'format',
					'runx oxfmt format',
					getAndCheckOutcome({ exitCode: oxfmtCode }),
					'Root',
				] satisfies TableRow,
				[
					'format shell',
					'runx shfmt fix --skip-if-unavailable',
					getAndCheckOutcome({
						exitCode: shfmtCode,
						skippedCode: SHFMT_SKIPPED_EXIT_CODE,
					}),
					'Root',
				] satisfies TableRow
			)
		}

		yield* Console.log(table.toString())

		if (didErr) {
			return yield* new ProcessExitError({ exitCode: 1 })
		}
	})
).pipe(
	Command.withDescription(
		'Fix deps/oxlint/format issues. If no options are provided, all fixes are run.'
	)
)
