import * as Command from 'effect/cli/Command'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'

import { ansi } from '../core/ansi'
import { CliUserError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { resolveRepoRoot } from '../core/repo-paths'
import { readPackageJson } from '../workspace/package-json'
import { updatePnpm } from '../workspace/pnpm'

const updateDepsCmd = Command.make(
	'deps',
	{},
	Effect.fnUntraced(function* () {
		yield* execInherit('run-update-deps', [], {
			cwd: yield* resolveRepoRoot,
			verbose: true,
		})
	})
).pipe(Command.withDescription('Update dependencies via syncpack'))

const updatePnpmCmd = Command.make(
	'pnpm',
	{},
	Effect.fnUntraced(function* () {
		yield* updatePnpm()
	})
).pipe(Command.withDescription('Update pnpm version'))

const updateTurboCmd = Command.make(
	'turbo',
	{},
	Effect.fnUntraced(function* () {
		const repoRoot = yield* resolveRepoRoot
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path

		yield* execInherit('pnpm', ['dlx', '@turbo/codemod@latest', 'update'], {
			cwd: repoRoot,
			verbose: true,
		})
		yield* Console.log(ansi.blue('updating @turbo/gen with syncpack...'))
		yield* execInherit('pnpm', ['syncpack', 'update', '--dependencies', '@turbo/gen'], {
			cwd: repoRoot,
			verbose: true,
		})
		yield* execInherit('runx', ['fix', '--deps'], {
			cwd: repoRoot,
			verbose: true,
		})

		const rootPkg = yield* readPackageJson(repoRoot)
		const turboVersion = rootPkg.devDependencies?.['turbo']
		if (!turboVersion) {
			return yield* new CliUserError({ message: 'Root package.json has no turbo devDependency' })
		}

		const misePath = path.join(repoRoot, '.mise.toml')
		if (yield* fs.exists(misePath).pipe(Effect.orElseSucceed(() => false))) {
			const miseToml = yield* fs.readFileString(misePath)
			const turboLine = /^(turbo\s*=\s*")(\d+\.\d+\.\d+)(")/m
			const currentVersion = miseToml.match(turboLine)?.[2]
			if (!currentVersion) {
				return yield* new CliUserError({
					message: '.mise.toml does not pin turbo as a plain `turbo = "x.y.z"` line',
				})
			}

			if (currentVersion !== turboVersion) {
				yield* Console.log(
					ansi.blue(`updating .mise.toml turbo ${currentVersion} -> ${turboVersion}...`)
				)
				yield* fs.writeFileString(misePath, miseToml.replace(turboLine, `$1${turboVersion}$3`))
				const miseWhich = yield* execCapture('which', ['mise'], { nothrow: true })
				if (miseWhich.exitCode === 0) {
					yield* execInherit('mise', ['up', 'turbo'], {
						cwd: repoRoot,
						verbose: true,
					})
				}
			}
		}
	})
).pipe(Command.withDescription('Update turbo version (must have clean working tree)'))

export const updateCmd = Command.make('update').pipe(
	Command.withDescription('Update things in the repo'),
	Command.withSubcommands([updateDepsCmd, updatePnpmCmd, updateTurboCmd])
)
