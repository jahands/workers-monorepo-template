import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'

import { ensureDevVarsExists } from '../core/dev-vars'
import { execInherit } from '../core/exec'
import { resolveRepoRoot } from '../core/repo-paths'
import { readPackageJson } from '../workspace/package-json'
import { forwardedArgs } from './internal/forwarded-args'

const devWranglerCmd = Command.make(
	'wrangler',
	{
		args: forwardedArgs('extraWranglerArgs', 'Arguments for wrangler dev, after `--`'),
	},
	Effect.fnUntraced(function* ({ args }) {
		yield* execInherit('bun', ['turbo', 'build'], { verbose: true })
		yield* ensureDevVarsExists()
		yield* execInherit('wrangler', ['dev', ...args], { verbose: true })
	})
).pipe(Command.withDescription('Build workspace dependencies and run wrangler dev'))

const devCfCmd = Command.make(
	'cf',
	{
		args: forwardedArgs('extraCfArgs', 'Arguments for cf dev, after `--`'),
	},
	Effect.fnUntraced(function* ({ args }) {
		yield* execInherit('bun', ['turbo', 'build'], { verbose: true })
		yield* ensureDevVarsExists()
		yield* execInherit('cf', ['dev', ...args], { verbose: true })
	})
).pipe(Command.withDescription('Build workspace dependencies and run cf dev'))

export const devCmd = Command.make(
	'dev',
	{
		args: forwardedArgs('args', 'Arguments to pass to the dev script, after `--`'),
	},
	Effect.fnUntraced(function* ({ args }) {
		const fs = yield* FileSystem.FileSystem
		const cwd = process.cwd()
		const repoRoot = yield* resolveRepoRoot
		const isRepoRoot = cwd === repoRoot

		const [hasDevScript, hasWranglerJsonc, hasCfConfig] = yield* Effect.all(
			[
				readPackageJson('.').pipe(
					Effect.map((pkg) => pkg.scripts?.['dev'] !== undefined),
					Effect.orElseSucceed(() => false)
				),
				fs.exists('./wrangler.jsonc').pipe(Effect.orElseSucceed(() => false)),
				fs.exists('./cloudflare.config.ts').pipe(Effect.orElseSucceed(() => false)),
			],
			{ concurrency: 3 }
		)

		if (!isRepoRoot && (hasWranglerJsonc || hasCfConfig || hasDevScript)) {
			yield* execInherit('pnpm', ['dev', ...args])
		} else {
			const argsWithSeparator = args.length > 0 ? ['--', ...args] : []
			yield* execInherit('pnpm', ['turbo', 'dev', ...argsWithSeparator])
		}
	})
).pipe(
	Command.withDescription('Run development server for Workers projects'),
	Command.withSubcommands([devCfCmd, devWranglerCmd])
)
