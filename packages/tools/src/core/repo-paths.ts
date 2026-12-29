// No relative imports: Node's ESM resolver, which loads `@repo/tools/path` outside Bun, rejects extensionless ones.
import * as BunFileSystem from '@effect/platform-bun/BunFileSystem'
import * as BunPath from '@effect/platform-bun/BunPath'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

export class RepoPathsError extends Schema.TaggedError<RepoPathsError>(
	'@repo/tools/core/RepoPathsError'
)('RepoPathsError', {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

const findUp = Effect.fnUntraced(function* (name: string, from: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	let dir = path.resolve(from)
	while (true) {
		const candidate = path.join(dir, name)
		if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
			return Option.some(candidate)
		}
		const parent = path.dirname(dir)
		if (parent === dir) {
			return Option.none<string>()
		}
		dir = parent
	}
})

export const resolveRepoRoot = Effect.gen(function* () {
	const path = yield* Path.Path
	// import.meta.dirname is undefined in CJS bundles (@turbo/gen) and `/$bunfs/root` in compiled Bun binaries.
	const starts = [
		Effect.sync(() => import.meta.dirname ?? process.cwd()),
		Effect.sync(() => process.cwd()),
	]
	const tried: string[] = []
	for (const start of starts) {
		const dir = yield* start
		if (tried.includes(dir)) {
			continue
		}
		tried.push(dir)
		const lockfile = yield* findUp('pnpm-lock.yaml', dir)
		if (Option.isSome(lockfile)) {
			return path.dirname(lockfile.value)
		}
	}
	return yield* new RepoPathsError({
		message: `unable to locate pnpm-lock.yaml from ${tried.join(' or ')}`,
	})
}).pipe(Effect.orDie)

const decodePackageJsonName = Schema.decodeEffect(
	Schema.fromJsonString(Schema.Struct({ name: Schema.String }))
)

export const readPackageName = Effect.fnUntraced(function* (cwd: string = process.cwd()) {
	const fs = yield* FileSystem.FileSystem
	const packageJson = yield* findUp('package.json', cwd)
	if (Option.isNone(packageJson)) {
		return yield* new RepoPathsError({ message: `unable to locate package.json from ${cwd}` })
	}
	const text = yield* fs
		.readFileString(packageJson.value)
		.pipe(Effect.mapError((cause) => new RepoPathsError({ message: cause.message, cause })))
	const { name } = yield* decodePackageJsonName(text).pipe(
		Effect.mapError(
			(cause) =>
				new RepoPathsError({ message: `unable to parse package.json: ${packageJson.value}`, cause })
		)
	)
	return name
})

const compatRuntime = ManagedRuntime.make(Layer.mergeAll(BunFileSystem.layer, BunPath.layer))

export const getRepoRoot = (): Promise<string> => compatRuntime.runPromise(resolveRepoRoot)

export const getPackageName = (cwd?: string): Promise<string> =>
	compatRuntime.runPromise(readPackageName(cwd))
