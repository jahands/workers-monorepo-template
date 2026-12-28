import { Command, Option } from '@commander-js/extra-typings'
import { cliError } from '@jahands/cli-tools'
import Table from 'cli-table3'
import pMap from 'p-map'
import { match } from 'ts-pattern'

import { getRepoRoot } from '../path'
import { readPackageJson } from '../workspace/package-json'

const filterPresets = [
	'with-wrangler-config',
	'with-cf-config',
	'with-vitest-config',
	'with-bun-lock',
] as const

export const runCmd = new Command('run')
	.description('Run commands in workspace packages matching a filter')
	.addOption(
		new Option('-F, --filter <preset>', 'filter preset for which packages to run within')
			.choices(filterPresets)
			.makeOptionMandatory()
	)
	.option(
		'--with-deps <deps>',
		'filter for packages with all given dependencies (comma separated)',
		(val) => val.split(',').map((s) => s.trim())
	)
	.option('-y, --yes', 'Auto-confirm to run within dirs', false)
	.option(
		'-c, --concurrency <n>',
		'How much concurrency to use',
		(val) => Number.parseInt(val, 10),
		1
	)
	.argument('<cmd...>', 'command to run - recommend adding -- first')
	.action(async (cmd, { filter, withDeps, yes, concurrency }) => {
		const repoRoot = getRepoRoot()
		const ignore = ['**/node_modules/**', '**/test/**']

		const patterns = match(filter)
			.with('with-wrangler-config', () => ['**/wrangler.jsonc'])
			.with('with-cf-config', () => ['**/cloudflare.config.ts'])
			.with('with-vitest-config', () => ['**/vitest.config.ts', '**/vitest.config.node.ts'])
			.with('with-bun-lock', () => ['**/bun.lockb', '**/bun.lock'])
			.exhaustive()

		const matchedFiles = await glob(patterns, {
			dot: true,
			ignore,
			cwd: repoRoot,
		})

		let dirs = [...new Set(matchedFiles.map((f) => path.dirname(f)))]

		if (withDeps && withDeps.length > 0) {
			const filtered = await pMap(
				dirs,
				async (dir) => {
					const pkgJson = await readPackageJson(path.join(repoRoot, dir))
					const matches = withDeps.every(
						(dep) => Boolean(pkgJson.dependencies?.[dep]) || Boolean(pkgJson.devDependencies?.[dep])
					)
					return matches ? dir : null
				},
				{ concurrency: 16 }
			)
			dirs = filtered.filter((d): d is string => d !== null)
		}

		dirs.sort()

		const table = new Table({
			head: [chalk.whiteBright('Directories')],
		})
		for (const dir of dirs) {
			table.push([dir])
		}
		echo(table.toString())
		echo(`${chalk.blue('Command: ')}${cmd.join(' ')}`)

		if (!yes) {
			const answer = await question('Run this command in the above directories? [y/N] ')
			if (answer.trim().toLowerCase() !== 'y') {
				throw cliError('Aborting!')
			}
		}

		await pMap(
			dirs,
			async (dir) => {
				const absDir = path.join(repoRoot, dir)
				echo(chalk.blue(`Running within: ${dir}`))
				echo(chalk.yellow(`$ ${cmd.join(' ')}`))
				await $({ cwd: absDir, stdio: 'inherit' })`${cmd}`
				echo('')
			},
			{ concurrency: Math.max(1, concurrency) }
		)
	})
