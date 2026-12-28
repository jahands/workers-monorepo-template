import * as CliError from 'effect/cli/CliError'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Match from 'effect/Match'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

import { readJsonUnknown } from '../core/fs-helpers'
import { decodePackageJson } from './package-json.schema'

import type { PackageJson } from './package-json.schema'

export * from './package-json.schema'

export class PackageJsonError extends Schema.TaggedError<PackageJsonError>(
	'@repo/tools/workspace/PackageJsonError'
)('PackageJsonError', {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {
	override get [CliError.userMessage]() {
		return this.message
	}
}

export const readPackageJson = Effect.fnUntraced(function* (
	dir = '.'
): Effect.fn.Return<PackageJson, PackageJsonError, FileSystem.FileSystem | Path.Path> {
	const path = yield* Path.Path
	const filePath = path.join(dir, 'package.json')
	const raw = yield* readJsonUnknown(filePath).pipe(
		Effect.mapError(
			(cause) => new PackageJsonError({ message: `Failed to read ${filePath}`, cause })
		)
	)
	return yield* decodePackageJson(raw).pipe(
		Effect.mapError(
			(cause) => new PackageJsonError({ message: `Invalid package.json at ${filePath}`, cause })
		)
	)
})

export const shouldRemoveSourcemapsBeforeDeploy = Effect.fnUntraced(function* (
	dir = '.'
): Effect.fn.Return<boolean, never, FileSystem.FileSystem | Path.Path> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	return yield* fs.exists(path.join(dir, 'vite.config.ts')).pipe(Effect.orElseSucceed(() => false))
})

export const getOutputDir = Effect.fnUntraced(function* (
	dir = '.'
): Effect.fn.Return<string, PackageJsonError, FileSystem.FileSystem | Path.Path> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path

	const [distDirExists, outputDirExists] = yield* Effect.all(
		[
			fs.exists(path.join(dir, 'dist')).pipe(Effect.orElseSucceed(() => false)),
			fs.exists(path.join(dir, '.output')).pipe(Effect.orElseSucceed(() => false)),
		],
		{ concurrency: 2 }
	)

	const existingDirs = Object.entries({
		distDirExists,
		outputDirExists,
	}).filter(([_, v]) => v === true)

	return yield* Match.value({ existingDirs, distDirExists, outputDirExists }).pipe(
		Match.when(
			({ existingDirs: dirs }) => dirs.length > 1,
			() =>
				Effect.fail(
					new PackageJsonError({
						message: `Multiple output directories - is this expected? Found: ${existingDirs.map(([k]) => k).join(', ')}`,
					})
				)
		),
		Match.when({ outputDirExists: true }, () => Effect.succeed('.output')),
		Match.when({ distDirExists: true }, () => Effect.succeed('dist')),
		Match.orElse(() => Effect.fail(new PackageJsonError({ message: 'No output directory found' })))
	)
})

export const isTanstackStartProject = Effect.fnUntraced(function* (
	dir = '.'
): Effect.fn.Return<boolean, PackageJsonError, FileSystem.FileSystem | Path.Path> {
	const pkgJson = yield* readPackageJson(dir)
	return (
		pkgJson.dependencies?.['@tanstack/react-start'] !== undefined ||
		pkgJson.devDependencies?.['@tanstack/react-start'] !== undefined
	)
})
