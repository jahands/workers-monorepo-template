import { Command } from '@commander-js/extra-typings'
import Table from 'cli-table3'

import { getRepoRoot } from '../path'
import { getOutcome, SHFMT_SKIPPED_EXIT_CODE } from '../proc'
import { checkChangesets } from '../workspace/changesets'

export const checkCmd = new Command('check')
	.description(
		'Check for issues with deps/lint/types/format/changesets. If no options are provided, all checks are run.'
	)

	.option('-r, --root', 'Run checks from root of repo. Defaults to cwd', false)
	.option('-d, --deps', 'Check for dependency issues with Syncpack')
	.option('-l, --lint', 'Check for oxlint issues')
	.option('-t, --types', 'Check for TypeScript issues')
	.option(
		'-f, --format',
		'Check for formatting issues with oxfmt. Also checks shell scripts if shfmt and rg (ripgrep) are available'
	)
	.option(
		'-w, --workers-types',
		'Check that Workers runtime types (worker-configuration.d.ts) are up to date'
	)
	.option('-c, --changesets', 'Validate changeset files in .changeset/')

	.option('--continue', 'Use --continue when executing turbo commands', false)

	.action(
		async ({
			root,
			deps,
			lint,
			types,
			format,
			workersTypes,
			changesets,
			continue: useContinue,
		}) => {
			const repoRoot = getRepoRoot()
			if (root) {
				cd(repoRoot)
			}

			if (!deps && !lint && !types && !format && !workersTypes && !changesets) {
				deps = true
				lint = true
				types = true
				format = true
				workersTypes = true
				changesets = true
			}

			const cwd = process.cwd()
			const runFromRoot = cwd === repoRoot
			const cwdName = path.basename(cwd)

			const turboFlags: string[] = []

			if (useContinue) {
				turboFlags.push('--continue')
			}

			const checks = {
				deps: ['syncpack', 'lint'],
				lint: ['run-oxlint'],
				types: ['turbo', ...turboFlags, 'check:types'],
				format: ['runx', 'oxfmt', 'check'],
				formatShell: ['runx', 'shfmt', 'check', '--skip-if-unavailable'],
				workersTypes: ['turbo', ...turboFlags, 'check:workers-types'],
				changesets: ['runx', 'check', 'changesets'],
			} as const satisfies { [key: string]: string[] }

			type TableRow = [string, string, string, string]
			const table = new Table({
				head: [
					chalk.whiteBright('Name'),
					chalk.whiteBright('Command'),
					chalk.whiteBright('Outcome'),
					chalk.whiteBright('Ran From'),
				] satisfies TableRow,
			})

			$.stdio = 'inherit'
			$.verbose = true
			$.nothrow = true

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

			if (deps) {
				const exitCode = await $({
					cwd: repoRoot,
				})`${checks.deps}`.exitCode
				table.push([
					'deps',
					checks.deps.join(' '),
					getAndCheckOutcome({ exitCode }),
					'Root',
				] satisfies TableRow)
			}

			if (lint) {
				const exitCode = await $`${checks.lint}`.exitCode
				table.push([
					'lint',
					checks.lint.join(' '),
					getAndCheckOutcome({ exitCode }),
					runFromRoot ? 'Root' : `cwd (${cwdName})`,
				] satisfies TableRow)
			}

			if (types) {
				const exitCode = await $`${checks.types}`.exitCode
				table.push([
					'types',
					checks.types.join(' '),
					getAndCheckOutcome({ exitCode }),
					runFromRoot ? 'Root' : `cwd (${cwdName})`,
				] satisfies TableRow)
			}

			if (workersTypes) {
				const exitCode = await $`${checks.workersTypes}`.exitCode
				table.push([
					'workers types',
					checks.workersTypes.join(' '),
					getAndCheckOutcome({ exitCode }),
					runFromRoot ? 'Root' : `cwd (${cwdName})`,
				] satisfies TableRow)
			}

			if (changesets) {
				const exitCode = await $({
					cwd: repoRoot,
				})`${checks.changesets}`.exitCode
				table.push([
					'changesets',
					checks.changesets.join(' '),
					getAndCheckOutcome({ exitCode }),
					'Root',
				] satisfies TableRow)
			}

			if (format) {
				echo(chalk.dim('checking formatting with oxfmt (and shfmt if available)...'))

				const [oxfmtProc, shfmtProc] = await Promise.all([
					$({
						cwd: repoRoot,
					})`${checks.format}`,

					$({
						cwd: repoRoot,
					})`${checks.formatShell}`,
				])

				table.push(
					[
						'format',
						checks.format.join(' '),
						getAndCheckOutcome({ exitCode: oxfmtProc.exitCode }),
						'Root',
					] satisfies TableRow,
					[
						'format shell',
						checks.formatShell.join(' '),
						getAndCheckOutcome({
							exitCode: shfmtProc.exitCode,
							skippedCode: SHFMT_SKIPPED_EXIT_CODE,
						}),
						'Root',
					] satisfies TableRow
				)
			}

			echo(table.toString())
			if (didErr) {
				process.exit(1)
			}
		}
	)

checkCmd
	.command('changesets')
	.description('Validate changeset files in .changeset/')
	.option('--staged', 'Check only staged changeset files in git index', false)
	.action(async ({ staged }) => {
		const errors = await checkChangesets({ staged })
		if (errors.length > 0) {
			for (const err of errors) {
				console.error(chalk.red(err))
			}
			process.exit(1)
		}
	})
