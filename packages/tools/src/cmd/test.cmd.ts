import os from 'node:os'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Latch from 'effect/Latch'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Result from 'effect/Result'
import * as Semaphore from 'effect/Semaphore'
import * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'

import { CliUserError, ProcessExitError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { resolveRepoRoot } from '../core/repo-paths'
import { forwardedArgs } from './internal/forwarded-args'
import {
	locationAt,
	locationFilterFiles,
	normalizeUpdateFlag,
	ownLocationFilters,
	parseVitestList,
	selectShard,
	TEST_SERVER_SUFFIX,
	toBunTestArgs,
	withoutLines,
} from './internal/test-args'
import { testEnvs } from './internal/test-env'

import type * as PlatformError from 'effect/PlatformError'
import type * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import type { CommandFailedError } from '../core/cli-error'
import type { ProcessEnv } from '../core/process-env'
import type { TestEnv, TestEnvs } from './internal/test-env'

const MAIN_CONFIG = 'vitest.config.ts'
const NODE_CONFIG = 'vitest.config.node.ts'
const VITEST_DEFAULTS: Record<string, string> = {
	'--testTimeout': '60000',
	'--maxConcurrency': '20',
}

type RunSuite = Effect.Effect<
	number,
	CommandFailedError | PlatformError.PlatformError,
	ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Stdio.Stdio
>

interface Suite {
	readonly name: string
	readonly run: RunSuite
}

interface TestPlan {
	readonly vitest: readonly Suite[]
	readonly testServer: Option.Option<(vitestDone: Option.Option<Effect.Effect<void>>) => RunSuite>
}

function vitestArgs(argv: readonly string[]): string[] {
	const defaults = Object.entries(VITEST_DEFAULTS)
		.filter(([flag]) => !argv.some((arg) => arg === flag || arg.startsWith(`${flag}=`)))
		.map(([flag, value]) => `${flag}=${value}`)
	return [...defaults, ...argv]
}

const listFiles = Effect.fnUntraced(function* (
	config: string,
	argv: readonly string[],
	locations: ReadonlyArray<Option.Option<string>>,
	env: TestEnv
) {
	const result = yield* execCapture(
		'vitest',
		['list', '--filesOnly', '-c', `./${config}`, ...withoutLines(argv, locations), '--json'],
		{ env, nothrow: true }
	)
	// Vitest fails listing a config that lacks the `--project` the user named.
	if (result.exitCode !== 0 && result.stderr.includes('No projects matched the filter')) {
		return []
	}
	if (result.exitCode !== 0) {
		return yield* new CliUserError({
			message: `\`vitest list -c ${config}\` failed (exit ${result.exitCode})\n${result.stderr}`,
		})
	}
	return yield* parseVitestList(result.stdout).pipe(
		Effect.mapError(
			(cause) =>
				new CliUserError({
					message: `unexpected \`vitest list -c ${config}\` output: ${cause.message}\n${result.stdout}`,
				})
		)
	)
})

const runVitest = (args: readonly string[], env: TestEnv) =>
	execInherit('vitest', ['run', ...args], { env, nothrow: true })

const runTestServer = Effect.fnUntraced(function* (
	files: readonly string[],
	bunArgs: readonly string[],
	preload: string,
	env: TestEnv,
	vitestDone: Option.Option<Effect.Effect<void>>
) {
	const stdio = yield* Stdio.Stdio
	const output = yield* Semaphore.make(1)
	const write = (text: string, sink: ReturnType<Stdio.Stdio['stdout']>) =>
		text === '' ? Effect.void : Stream.make(text).pipe(Stream.run(sink))
	const inherit = files.length === 1 && Option.isNone(vitestDone)
	const codes = yield* Effect.forEach(
		files,
		Effect.fnUntraced(function* (file) {
			const args = ['test', '--preload', preload, ...bunArgs, file]
			if (inherit) {
				return yield* execInherit('bun', args, { env, nothrow: true })
			}
			const result = yield* execCapture('bun', args, { env, nothrow: true })
			yield* Option.getOrElse(vitestDone, () => Effect.void)
			yield* output.withPermit(
				Effect.andThen(write(result.stdout, stdio.stdout()), write(result.stderr, stdio.stderr()))
			)
			return result.exitCode
		}),
		{ concurrency: Math.max(2, os.availableParallelism()) }
	)
	return codes.find((exitCode) => exitCode !== 0) ?? 0
})

const failedListing = (name: string, message: string): Suite => ({
	name,
	run: Console.error(message).pipe(Effect.as(1)),
})

const planSuites = Effect.fnUntraced(function* (
	rawArgv: readonly string[],
	envs: TestEnvs
): Effect.fn.Return<
	TestPlan,
	CliUserError | CommandFailedError | PlatformError.PlatformError,
	ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | ProcessEnv
> {
	const fs = yield* FileSystem.FileSystem
	const hasMainConfig = yield* fs.exists(MAIN_CONFIG)
	const hasNodeConfig = yield* fs.exists(NODE_CONFIG)
	if (!hasMainConfig && !hasNodeConfig) {
		return { vitest: [], testServer: Option.none() }
	}

	const env = envs.vitest
	const argv = normalizeUpdateFlag(rawArgv)
	const locations = yield* locationFilterFiles(argv)
	const { args, shard, passWithNoTests, ignored } = toBunTestArgs(argv)
	const passOnEmpty = Option.getOrElse(passWithNoTests, () => false)
	// Vitest exits 1 when a shard gets no files; listing still catches filters that match nothing.
	const runArgv =
		Option.isSome(shard) && Option.isNone(passWithNoTests) ? [...argv, '--passWithNoTests'] : argv

	const listMain = hasMainConfig && (hasNodeConfig || Option.isSome(shard)) && argv.length > 0
	const mainListed = listMain
		? Option.some(yield* Effect.result(listFiles(MAIN_CONFIG, argv, locations, env)))
		: Option.none()
	const nodeListed = hasNodeConfig
		? Option.some(yield* Effect.result(listFiles(NODE_CONFIG, argv, locations, env)))
		: Option.none()
	const filesOf = (listed: typeof mainListed) =>
		Option.match(listed, {
			onNone: (): readonly string[] => [],
			onSome: (result) => Result.getOrElse(result, (): readonly string[] => []),
		})
	const mainFiles = filesOf(mainListed)
	const files = filesOf(nodeListed)
	const serverFiles = files.filter((file) => file.endsWith(TEST_SERVER_SUFFIX))
	const nodeFiles = files.filter((file) => !file.endsWith(TEST_SERVER_SUFFIX))

	const listingFailure = (name: string, listed: typeof mainListed) =>
		Option.map(Option.flatMap(listed, Result.getFailure), (err) => failedListing(name, err.message))

	const suites: Suite[] = []
	if (hasMainConfig && !listMain) {
		suites.push({
			name: MAIN_CONFIG,
			run: runVitest(vitestArgs(runArgv), env),
		})
	} else if (mainFiles.length > 0) {
		const mainArgs = ownLocationFilters(runArgv, locations, mainFiles, files)
		suites.push({
			name: MAIN_CONFIG,
			run: runVitest(vitestArgs(mainArgs), env),
		})
	}
	suites.push(
		...Option.toArray(listingFailure(MAIN_CONFIG, mainListed)),
		...Option.toArray(listingFailure(NODE_CONFIG, nodeListed))
	)
	if (nodeFiles.length > 0) {
		const nodeArgs = ownLocationFilters(runArgv, locations, nodeFiles, [
			...mainFiles,
			...serverFiles,
		])
		const configArgs = ['-c', `./${NODE_CONFIG}`, `--exclude=**/*${TEST_SERVER_SUFFIX}`]
		suites.push({
			name: NODE_CONFIG,
			run: runVitest([...configArgs, ...vitestArgs(nodeArgs)], env),
		})
	}

	// Listing strips line numbers, so Vitest never checks a filter for a file no config includes.
	const listedFiles = [...mainFiles, ...files]
	const unknownLocations = argv.filter((_, i) =>
		Option.exists(locationAt(locations, i), (file) => !listedFiles.includes(file))
	)
	const everyConfigListed =
		(!hasMainConfig || Option.exists(mainListed, Result.isSuccess)) &&
		(!hasNodeConfig || Option.exists(nodeListed, Result.isSuccess))
	if (unknownLocations.length > 0 && everyConfigListed && !passOnEmpty) {
		return yield* new CliUserError({
			message: `no selected test file matches: ${unknownLocations.join(' ')}`,
		})
	}

	let testServer: TestPlan['testServer'] = Option.none()
	const shardFiles = selectShard(serverFiles, shard)
	if (shardFiles.length > 0) {
		const lineFilters = argv.filter((_, i) =>
			Option.exists(locationAt(locations, i), (file) => shardFiles.includes(file))
		)
		if (ignored.length > 0 || lineFilters.length > 0) {
			yield* Console.error(`runx test: bun test ignores ${[...ignored, ...lineFilters].join(' ')}`)
		}
		const path = yield* Path.Path
		const preload = path.join(
			yield* resolveRepoRoot,
			'packages/tools/src/cmd/internal/bun-vitest-preload.ts'
		)
		testServer = Option.some((vitestDone) =>
			runTestServer(shardFiles, args, preload, envs.testServer, vitestDone)
		)
	}
	const shardEmptied = serverFiles.length > 0 && shardFiles.length === 0
	const passEmptyShard = shardEmptied && !Option.contains(passWithNoTests, false)

	if (suites.length === 0 && Option.isNone(testServer) && !passEmptyShard && !passOnEmpty) {
		return yield* new CliUserError({
			message:
				rawArgv.length > 0 ? `no test files match: ${rawArgv.join(' ')}` : 'no test files found',
		})
	}
	return { vitest: suites, testServer }
})

const runSuites = Effect.fnUntraced(function* ({ vitest, testServer }: TestPlan) {
	const vitestDone = yield* Latch.make()
	const [vitestResults, testServerResults] = yield* Effect.all(
		[
			Effect.forEach(vitest, ({ name, run }) => Effect.map(run, (code) => ({ name, code })), {
				concurrency: 1,
			}).pipe(Effect.tap(vitestDone.open)),
			Option.match(testServer, {
				onNone: () => Effect.succeed([]),
				onSome: (run) =>
					run(vitest.length > 0 ? Option.some(vitestDone.await) : Option.none()).pipe(
						Effect.map((code) => [{ name: 'test-server', code }])
					),
			}),
		],
		{ concurrency: 2 }
	)
	const results = [...vitestResults, ...testServerResults]
	if (results.length > 1) {
		const summary = results
			.map(({ name, code }) => (code === 0 ? `${name} passed` : `${name} failed (exit ${code})`))
			.join(', ')
		yield* Console.log(`runx test: ${summary}`)
	}
	const failed = results.find((result) => result.code !== 0)
	if (failed) {
		return yield* new ProcessExitError({ exitCode: failed.code })
	}
})

export const testCmd = Command.make(
	'test',
	{
		watch: Flag.Boolean('watch').pipe(
			Flag.withAlias('w'),
			Flag.withDescription('Re-run when a .ts file changes'),
			Flag.withDefault(false)
		),
		args: forwardedArgs(
			'args',
			'Vitest arguments after `--`: file and directory filters, -t, -u, --bail, --shard'
		),
	},
	Effect.fnUntraced(function* ({ watch, args }) {
		if (watch) {
			return yield* execInherit('watchexec', [
				'--shell=none',
				'-re',
				'ts',
				'--',
				'runx',
				'test',
				'--',
				...args,
			])
		}

		const envs = yield* testEnvs
		yield* runSuites(yield* planSuites(args, envs))
	})
).pipe(
	Command.withDescription(
		`Run the package's tests. ${MAIN_CONFIG} and ${NODE_CONFIG} run under Vitest, except *${TEST_SERVER_SUFFIX} files, which run under bun test`
	)
)
