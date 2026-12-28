import type * as CliError from 'effect/cli/CliError'
import type * as Command from 'effect/cli/Command'
import type * as FileSystem from 'effect/FileSystem'
import type * as HttpClient from 'effect/http/HttpClient'
import type * as LayerType from 'effect/Layer'
import type * as Path from 'effect/Path'
import type * as PlatformError from 'effect/PlatformError'
import type * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import type * as Schema from 'effect/Schema'
import type * as Stdio from 'effect/Stdio'
import type * as Terminal from 'effect/Terminal'
import type { CliUserError, CommandFailedError, ProcessExitError } from '../core/cli-error'
import type { FsJsonError, GlobError } from '../core/fs-helpers'
import type { ProcessEnv } from '../core/process-env'
import type { PackageJsonError } from '../workspace/package-json'
import type { Workspace, WorkspaceError } from '../workspace/workspace'

type BaseRunxServices =
	| FileSystem.FileSystem
	| Path.Path
	| ChildProcessSpawner.ChildProcessSpawner
	| HttpClient.HttpClient
	| Stdio.Stdio
	| Terminal.Terminal
	| ProcessEnv

type RunxCommandServices = BaseRunxServices | Workspace

type RunxServicesFor<NeedsWorkspace extends boolean> =
	| BaseRunxServices
	| (NeedsWorkspace extends true ? Workspace : never)

type RunxCommandError =
	| CliError.CliError
	| CliUserError
	| CommandFailedError
	| ProcessExitError
	| WorkspaceError
	| PackageJsonError
	| FsJsonError
	| GlobError
	| PlatformError.PlatformError
	| Schema.SchemaError

// Name is invariant on Command<Name, Input, ContextInput, E, R>, so heterogeneous
// top-level commands widen Name/Input/ContextInput while keeping exact E and R.
type RunxSubcommand<R = RunxCommandServices> = Command.Command<
	// oxlint-disable-next-line typescript/no-explicit-any
	any,
	// oxlint-disable-next-line typescript/no-explicit-any
	any,
	// oxlint-disable-next-line typescript/no-explicit-any
	any,
	RunxCommandError,
	R
>

interface LazyCommandEntry {
	readonly name: string
	readonly aliases?: readonly string[] | undefined
	readonly description: string
	readonly needsWorkspace: boolean
	readonly load: () => Promise<RunxSubcommand>
}

function lazyCommand<NeedsWorkspace extends boolean = false>(entry: {
	readonly name: string
	readonly aliases?: readonly string[] | undefined
	readonly description: string
	readonly needsWorkspace?: NeedsWorkspace
	readonly load: () => Promise<RunxSubcommand<RunxServicesFor<NeedsWorkspace>>>
}): LazyCommandEntry {
	return {
		...entry,
		needsWorkspace: entry.needsWorkspace ?? false,
	}
}

const lazyCommands: readonly LazyCommandEntry[] = [
	lazyCommand({
		name: 'check',
		description:
			'Check for issues with deps/oxlint/types/workers-types/format/changesets. If no options are provided, all checks are run.',
		needsWorkspace: true,
		load: async () => (await import('../cmd/check.cmd')).checkCmd,
	}),
	lazyCommand({
		name: 'fix',
		description: 'Fix deps/oxlint/format issues. If no options are provided, all fixes are run.',
		load: async () => (await import('../cmd/fix.cmd')).fixCmd,
	}),
	lazyCommand({
		name: 'dev',
		description: 'Run development server for Workers projects',
		load: async () => (await import('../cmd/dev.cmd')).devCmd,
	}),
	lazyCommand({
		name: 'build',
		description: 'Build Workers and packages',
		load: async () => (await import('../cmd/build.cmd')).buildCmd,
	}),
	lazyCommand({
		name: 'deploy',
		description: 'Deploy Workers projects',
		load: async () => (await import('../cmd/deploy.cmd')).deployCmd,
	}),
	lazyCommand({
		name: 'ci',
		description: 'Scripts used in CI',
		load: async () => (await import('../cmd/ci.cmd')).ciCmd,
	}),
	lazyCommand({
		name: 'oxfmt',
		description: 'Format and check code with oxfmt',
		load: async () => (await import('../cmd/oxfmt.cmd')).oxfmtCmd,
	}),
	lazyCommand({
		name: 'shfmt',
		description: 'Format shell scripts with shfmt',
		load: async () => (await import('../cmd/shfmt.cmd')).shfmtCmd,
	}),
	lazyCommand({
		name: 'run',
		description: 'Run commands in workspace packages matching a filter',
		load: async () => (await import('../cmd/run.cmd')).runCmd,
	}),
	lazyCommand({
		name: 'test',
		description: 'Run Vitest and test-server test suites for the current package',
		load: async () => (await import('../cmd/test.cmd')).testCmd,
	}),
	lazyCommand({
		name: 'update',
		description: 'Update things in the repo',
		load: async () => (await import('../cmd/update.cmd')).updateCmd,
	}),
]

function findEntry(token: string | undefined): LazyCommandEntry | undefined {
	if (!token || token.startsWith('-')) {
		return undefined
	}
	return lazyCommands.find(
		(entry) => entry.name === token || (entry.aliases?.includes(token) ?? false)
	)
}

function formatRootHelp(): string {
	const nameWidth = Math.max(
		...lazyCommands.map((entry) =>
			entry.aliases?.length ? `${entry.name}|${entry.aliases.join('|')}`.length : entry.name.length
		)
	)
	const lines = [
		'DESCRIPTION',
		'  A CLI for scripts that automate this repo',
		'',
		'USAGE',
		'  $ runx <subcommand> [options]',
		'',
		'OPTIONS',
		'  -h, --help    Show help information',
		'',
		'COMMANDS',
		...lazyCommands.map((entry) => {
			const label = entry.aliases?.length ? `${entry.name}|${entry.aliases.join('|')}` : entry.name
			const desc = entry.description ? `  ${entry.description}` : ''
			return `  ${label.padEnd(nameWidth)}${desc}`
		}),
	]
	return `${lines.join('\n')}\n`
}

function normalizeArgs(rawArgs: readonly string[]): string[] {
	return rawArgs[0] === 'help' && rawArgs.length > 1
		? [...rawArgs.slice(1), '--help']
		: [...rawArgs]
}

async function main() {
	const rawArgs = process.argv.slice(2)

	if (
		rawArgs.length === 0 ||
		(rawArgs.length === 1 &&
			(rawArgs[0] === '-h' || rawArgs[0] === '--help' || rawArgs[0] === 'help'))
	) {
		process.stdout.write(formatRootHelp())
		process.exit(0)
	}

	const args = normalizeArgs(rawArgs)
	const matched = findEntry(args[0])
	const needWorkspace = matched?.needsWorkspace ?? false

	const [CommandMod, Effect, Layer, { RunxPlatformLayer, runCliMain }, workspaceMod, loaded] =
		await Promise.all([
			import('effect/cli/Command'),
			import('effect/Effect'),
			import('effect/Layer'),
			import('../core/runtime'),
			needWorkspace ? import('../workspace/workspace') : Promise.resolve(undefined),
			matched ? matched.load() : Promise.resolve(undefined),
		])

	const subcommands: readonly RunxSubcommand[] = loaded
		? [loaded]
		: lazyCommands.map((entry): RunxSubcommand => {
				let cmd = CommandMod.make(entry.name, {}, () => Effect.void).pipe(
					CommandMod.withDescription(entry.description)
				)
				if (entry.aliases) {
					for (const alias of entry.aliases) {
						cmd = cmd.pipe(CommandMod.withAlias(alias))
					}
				}
				return cmd
			})

	const root = CommandMod.make('runx').pipe(
		CommandMod.withDescription('A CLI for scripts that automate this repo'),
		CommandMod.withSubcommands(subcommands)
	)

	let appLayer: LayerType.Layer<RunxCommandServices> =
		RunxPlatformLayer as LayerType.Layer<RunxCommandServices>
	if (workspaceMod) {
		appLayer = Layer.merge(
			appLayer,
			workspaceMod.Workspace.layerNoDeps.pipe(Layer.provide(RunxPlatformLayer))
		) as LayerType.Layer<RunxCommandServices>
	}

	const program = CommandMod.runWith(root, { version: '0.0.0' })(args).pipe(
		// @effect-diagnostics-next-line strictEffectProvide:off
		Effect.provide(appLayer)
	)

	runCliMain(program)
}

void main()
