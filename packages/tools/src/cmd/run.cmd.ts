import Table from 'cli-table3'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Prompt from 'effect/cli/Prompt'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'

import { ansi } from '../core/ansi'
import { CliUserError } from '../core/cli-error'
import { execPrefixed } from '../core/exec'
import { globFiles } from '../core/fs-helpers'
import { resolveRepoRoot } from '../core/repo-paths'
import { readPackageJson } from '../workspace/package-json'

const filterPresets = [
	'with-wrangler-config',
	'with-cf-config',
	'with-vitest-config',
	'with-bun-lock',
] as const

export const runCmd = Command.make(
	'run',
	{
		filter: Flag.Literals('filter', filterPresets).pipe(
			Flag.withAlias('F'),
			Flag.withDescription('filter preset for which packages to run within')
		),
		withDeps: Flag.String('with-deps').pipe(
			Flag.withDescription('filter for packages with all given dependencies (comma separated)'),
			Flag.map((s) => s.split(',').map((item) => item.trim())),
			Flag.optional
		),
		yes: Flag.Boolean('yes').pipe(
			Flag.withAlias('y'),
			Flag.withDescription('Auto-confirm to run within dirs'),
			Flag.withDefault(false)
		),
		concurrency: Flag.Int('concurrency').pipe(
			Flag.withAlias('c'),
			Flag.withDescription('How much concurrency to use'),
			Flag.withDefault(1)
		),
		cmd: Argument.String('cmd').pipe(
			Argument.withDescription('command to run - recommend adding -- first'),
			Argument.variadic({ min: 1 })
		),
	},
	Effect.fnUntraced(function* ({ filter, withDeps, yes, concurrency, cmd }) {
		const path = yield* Path.Path
		const repoRoot = yield* resolveRepoRoot
		const ignore = ['**/node_modules/**', '**/test/**']

		const patterns = Match.value(filter).pipe(
			Match.when('with-wrangler-config', () => ['**/wrangler.jsonc']),
			Match.when('with-cf-config', () => ['**/cloudflare.config.ts']),
			Match.when('with-vitest-config', () => ['**/vitest.config.ts', '**/vitest.config.node.ts']),
			Match.when('with-bun-lock', () => ['**/bun.lockb', '**/bun.lock']),
			Match.exhaustive
		)

		const matchedFiles = yield* globFiles(patterns, {
			dot: true,
			ignore,
			cwd: repoRoot,
		}).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		let dirs = [...new Set(matchedFiles.map((f) => path.dirname(f)))]

		if (Option.isSome(withDeps)) {
			const requiredDeps = withDeps.value
			dirs = yield* Effect.filter(
				dirs,
				(dir) =>
					readPackageJson(path.join(repoRoot, dir)).pipe(
						Effect.mapBoth({
							onSuccess: (pkgJson) =>
								requiredDeps.every(
									(dep) =>
										Boolean(pkgJson.dependencies?.[dep]) || Boolean(pkgJson.devDependencies?.[dep])
								),
							onFailure: (cause) => new CliUserError({ message: cause.message }),
						})
					),
				{ concurrency: 16 }
			)
		}

		dirs.sort()

		const table = new Table({
			head: [ansi.whiteBright('Directories')],
		})
		for (const dir of dirs) {
			table.push([dir])
		}
		yield* Console.log(table.toString())
		yield* Console.log(`${ansi.blue('Command: ')}${cmd.join(' ')}`)

		if (!yes) {
			const confirmed = yield* Prompt.Confirm({
				message: 'Run this command in the above directories?',
				initial: false,
			}).pipe(Effect.mapError(() => new CliUserError({ message: 'Aborting!' })))
			if (!confirmed) {
				return yield* new CliUserError({ message: 'Aborting!' })
			}
		}

		const [bin, ...args] = cmd
		if (!bin) {
			return yield* new CliUserError({ message: 'missing command to run' })
		}

		yield* Effect.forEach(
			dirs,
			(dir) =>
				Effect.gen(function* () {
					const absDir = path.join(repoRoot, dir)
					yield* Console.log(ansi.blue(`Running within: ${dir}`))
					yield* Console.log(ansi.yellow(`$ ${cmd.join(' ')}`))
					yield* execPrefixed(bin, args, {
						cwd: absDir,
						prefix: `${ansi.grey(dir)} `,
						groupOutput: true,
					})
					yield* Console.log('')
				}),
			{ concurrency: Math.max(1, concurrency) }
		)
	})
).pipe(Command.withDescription('Run commands in workspace packages matching a filter'))
