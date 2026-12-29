import Table from 'cli-table3'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'

import { ansi } from '../core/ansi'
import { CliUserError, ProcessExitError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { globFiles } from '../core/fs-helpers'
import { getOutcome, SHFMT_SKIPPED_EXIT_CODE } from '../core/process'
import { resolveRepoRoot } from '../core/repo-paths'
import { validateChangeset } from '../workspace/changesets'
import { Workspace } from '../workspace/workspace'

const checkChangesetsCmd = Command.make(
	'changesets',
	{
		staged: Flag.Boolean('staged').pipe(
			Flag.withDescription('Check only changesets staged for commit'),
			Flag.withDefault(false)
		),
	},
	Effect.fnUntraced(function* ({ staged }) {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const workspace = yield* Workspace
		const repoRoot = yield* resolveRepoRoot

		const paths = staged
			? yield* execCapture(
					'git',
					[
						'diff',
						'--cached',
						'--name-only',
						'--diff-filter=ACMR',
						'-z',
						'--',
						':(glob).changeset/*.md',
						':!.changeset/README.md',
					],
					{ cwd: repoRoot }
				).pipe(
					Effect.mapBoth({
						onSuccess: (res) => res.stdout.split('\0').filter(Boolean),
						onFailure: (cause) => new CliUserError({ message: cause.message }),
					})
				)
			: yield* globFiles('.changeset/*.md', {
					cwd: repoRoot,
					ignore: ['.changeset/README.md'],
				}).pipe(
					Effect.mapBoth({
						onSuccess: (list) => list.sort(),
						onFailure: (cause) => new CliUserError({ message: cause.message }),
					})
				)

		if (paths.length === 0) return

		const packages = yield* workspace.packages.pipe(
			Effect.mapError((err) => new CliUserError({ message: err.message }))
		)
		const packageDirs = new Map(
			packages.map((pkg) => [pkg.name, path.basename(pkg.path).toLowerCase()])
		)

		const results = yield* Effect.forEach(
			paths,
			(changesetPath) =>
				Effect.gen(function* () {
					const content = staged
						? yield* execCapture('git', ['show', `:${changesetPath}`], { cwd: repoRoot }).pipe(
								Effect.mapBoth({
									onSuccess: (res) => res.stdout,
									onFailure: (cause) => new CliUserError({ message: cause.message }),
								})
							)
						: yield* fs.readFileString(path.join(repoRoot, changesetPath)).pipe(
								Effect.mapError(
									(cause) =>
										new CliUserError({
											message: `Failed to read ${changesetPath}: ${cause.message}`,
										})
								)
							)
					return yield* validateChangeset({ packageDirs, path: changesetPath, content }).pipe(
						Effect.result
					)
				}),
			{ concurrency: 100 }
		)

		let errCount = 0
		for (const res of results) {
			if (res._tag === 'Failure') {
				yield* Console.log(ansi.red(res.failure.message))
				errCount++
			}
		}

		if (errCount > 0) {
			return yield* new CliUserError({
				message: `${errCount} changeset issue${errCount > 1 ? 's' : ''}`,
			})
		}
	})
).pipe(Command.withDescription('Lint changesets'))

export const checkCmd = Command.make(
	'check',
	{
		root: Flag.Boolean('root').pipe(
			Flag.withAlias('r'),
			Flag.withDescription('Run checks from root of repo. Defaults to cwd'),
			Flag.withDefault(false)
		),
		deps: Flag.Boolean('deps').pipe(
			Flag.withAlias('d'),
			Flag.withDescription('Check for dependency issues with Syncpack'),
			Flag.withDefault(false)
		),
		lint: Flag.Boolean('lint').pipe(
			Flag.withAlias('l'),
			Flag.withDescription('Check for oxlint issues'),
			Flag.withDefault(false)
		),
		types: Flag.Boolean('types').pipe(
			Flag.withAlias('t'),
			Flag.withDescription('Check for TypeScript issues'),
			Flag.withDefault(false)
		),
		format: Flag.Boolean('format').pipe(
			Flag.withAlias('f'),
			Flag.withDescription(
				'Check for formatting issues with oxfmt. Also checks shell scripts if shfmt and rg (ripgrep) are available'
			),
			Flag.withDefault(false)
		),
		workersTypes: Flag.Boolean('workers-types').pipe(
			Flag.withAlias('w'),
			Flag.withDescription(
				'Check that Workers runtime types (worker-configuration.d.ts) are up to date'
			),
			Flag.withDefault(false)
		),
		changesets: Flag.Boolean('changesets').pipe(
			Flag.withAlias('c'),
			Flag.withDescription(
				'Check changeset title prefixes, redundant package scopes and the 120-character limit'
			),
			Flag.withDefault(false)
		),
		useContinue: Flag.Boolean('continue').pipe(
			Flag.withDescription('Use --continue when executing turbo commands'),
			Flag.withDefault(false)
		),
	},
	Effect.fnUntraced(function* ({
		root,
		deps,
		lint,
		types,
		format,
		workersTypes,
		changesets,
		useContinue,
	}) {
		const path = yield* Path.Path
		const repoRoot = yield* resolveRepoRoot

		if (!deps && !lint && !types && !format && !workersTypes && !changesets) {
			deps = true
			lint = true
			types = true
			format = true
			workersTypes = true
			changesets = true
		}

		const cwd = root ? repoRoot : process.cwd()
		const runFromRoot = cwd === repoRoot
		const cwdName = path.basename(cwd)
		const ranFromLabel = runFromRoot ? 'Root' : `cwd (${cwdName})`
		const turboFlags = useContinue ? ['--continue'] : []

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

		const runCheck = (bin: string, args: readonly string[], targetCwd = cwd) =>
			execInherit(bin, args, { cwd: targetCwd, verbose: true, nothrow: true }).pipe(
				Effect.orElseSucceed(() => 1)
			)

		if (deps) {
			const exitCode = yield* runCheck('syncpack', ['lint'], repoRoot)
			table.push([
				'deps',
				'syncpack lint',
				getAndCheckOutcome({ exitCode }),
				'Root',
			] satisfies TableRow)
		}

		if (lint) {
			const exitCode = yield* runCheck('run-oxlint', [])
			table.push([
				'oxlint',
				'run-oxlint',
				getAndCheckOutcome({ exitCode }),
				ranFromLabel,
			] satisfies TableRow)
		}

		if (types) {
			const args = [...turboFlags, 'check:types']
			const exitCode = yield* runCheck('turbo', args)
			table.push([
				'types',
				['turbo', ...args].join(' '),
				getAndCheckOutcome({ exitCode }),
				ranFromLabel,
			] satisfies TableRow)
		}

		if (workersTypes) {
			const args = [...turboFlags, 'check:workers-types']
			const exitCode = yield* runCheck('turbo', args)
			table.push([
				'workers types',
				['turbo', ...args].join(' '),
				getAndCheckOutcome({ exitCode }),
				ranFromLabel,
			] satisfies TableRow)
		}

		if (changesets) {
			const exitCode = yield* runCheck('runx', ['check', 'changesets'], repoRoot)
			table.push([
				'changesets',
				'runx check changesets',
				getAndCheckOutcome({ exitCode }),
				'Root',
			] satisfies TableRow)
		}

		if (format) {
			yield* Console.log(ansi.dim('checking formatting with oxfmt (and shfmt if available)...'))
			const [oxfmtCode, shfmtCode] = yield* Effect.all(
				[
					runCheck('runx', ['oxfmt', 'check'], repoRoot),
					runCheck('runx', ['shfmt', 'check', '--skip-if-unavailable'], repoRoot),
				],
				{ concurrency: 2 }
			)

			table.push(
				[
					'format',
					'runx oxfmt check',
					getAndCheckOutcome({ exitCode: oxfmtCode }),
					'Root',
				] satisfies TableRow,
				[
					'format shell',
					'runx shfmt check --skip-if-unavailable',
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
		'Check for issues with deps/oxlint/types/workers-types/format/changesets. If no options are provided, all checks are run.'
	),
	Command.withSubcommands([checkChangesetsCmd])
)
