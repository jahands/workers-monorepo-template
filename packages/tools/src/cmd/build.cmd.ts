import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

import { CliUserError } from '../core/cli-error'
import { isCI } from '../core/environment'
import { execInherit } from '../core/exec'
import { globFiles } from '../core/fs-helpers'
import { timed } from '../core/time'
import { TSHelpers } from '../core/tsconfig'

import type * as esbuild from 'esbuild'
import type { TSCompilerOptions } from '../core/tsconfig'

const SourcemapSchema = Schema.Union([
	Schema.Literals(['both', 'linked', 'inline', 'external']),
	Schema.Boolean,
])

function parseSourcemap(
	raw: string
): 'both' | 'linked' | 'inline' | 'external' | boolean | undefined {
	if (raw === 'both' || raw === 'linked' || raw === 'inline' || raw === 'external') {
		return raw
	}
	if (raw === 'true' || raw === '1') return true
	if (raw === 'false' || raw === '0') return false
	return undefined
}

const buildWranglerCmd = Command.make(
	'wrangler',
	{
		output: Flag.Boolean('output').pipe(
			Flag.withDescription(
				'Output to ./dist directory (pass --no-output for frameworks with their own build)'
			),
			Flag.withDefault(true)
		),
		minify: Flag.Boolean('minify').pipe(
			Flag.withDescription(
				'Use --minify flag (pass --no-minify for frameworks that already minify the output)'
			),
			Flag.withDefault(true)
		),
		config: Flag.String('config').pipe(
			Flag.withAlias('c'),
			Flag.withDescription('Use specified wrangler config'),
			Flag.optional
		),
	},
	Effect.fnUntraced(function* ({ output, minify, config }) {
		const args: string[] = ['deploy', '--dry-run']
		if (Option.isSome(config)) args.push('--config', config.value)
		if (minify) args.push('--minify')
		if (output) args.push('--outdir', './dist')

		yield* timed(
			'wrangler build',
			execInherit('wrangler', args, {
				verbose: true,
				env: (yield* isCI) ? undefined : { FORCE_COLOR: '1' },
			})
		)
	})
).pipe(Command.withDescription('Build a Workers project with Wrangler'))

const buildCfCmd = Command.make(
	'cf',
	{},
	Effect.fnUntraced(function* () {
		yield* timed(
			'cf build',
			execInherit('cf', ['build'], {
				verbose: true,
				env: (yield* isCI) ? undefined : { FORCE_COLOR: '1' },
			})
		)
	})
).pipe(Command.withDescription('Build a Workers project with the cf CLI'))

const buildViteCmd = Command.make(
	'vite',
	{},
	Effect.fnUntraced(function* () {
		yield* timed(
			'vite build',
			execInherit('vite', ['build'], {
				verbose: true,
				env: (yield* isCI) ? undefined : { FORCE_COLOR: '1' },
			})
		)
	})
).pipe(Command.withDescription('Build a project with Vite'))

const buildTscCmd = Command.make(
	'tsc',
	{
		entrypoints: Argument.String('entrypoint').pipe(
			Argument.withDescription('Entrypoint(s) for the program'),
			Argument.variadic({ min: 1 })
		),
		rootDir: Flag.String('root-dir').pipe(
			Flag.withAlias('r'),
			Flag.withDescription('Root dir for tsc to use (overrides tsconfig.json)'),
			Flag.optional
		),
	},
	Effect.fnUntraced(function* ({ entrypoints, rootDir }) {
		const fs = yield* FileSystem.FileSystem
		const tsHelpers = yield* Effect.tryPromise({
			try: () => new TSHelpers().init(),
			catch: (cause) =>
				new CliUserError({ message: `Failed to load typescript: ${String(cause)}` }),
		})
		yield* fs
			.remove('./dist', { recursive: true, force: true })
			.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		const tsOptions: TSCompilerOptions = {
			...tsHelpers.getTSConfig(),
			...(Option.isSome(rootDir) ? { rootDir: rootDir.value } : {}),
		}
		tsHelpers.ts.createProgram([...entrypoints], tsOptions).emit()
	})
).pipe(Command.withDescription('Build a library with tsc'))

const buildBundleLibCmd = Command.make(
	'bundle-lib',
	{
		entrypoints: Argument.String('entrypoints').pipe(
			Argument.withDescription('Entrypoint(s) of the app. e.g. src/index.ts'),
			Argument.variadic({ min: 1 })
		),
		rootDir: Flag.String('root-dir').pipe(
			Flag.withAlias('d'),
			Flag.withDescription('Root directory to look for entrypoints'),
			Flag.optional
		),
		format: Flag.Literals('format', ['esm', 'cjs']).pipe(
			Flag.withAlias('f'),
			Flag.withDescription('Formats to use (options: esm, cjs)'),
			Flag.atLeast(0)
		),
		ext: Flag.String('ext').pipe(
			Flag.withDescription('Override output extension'),
			Flag.map((s) => (s.startsWith('.') ? s : `.${s}`)),
			Flag.optional
		),
		minify: Flag.Boolean('minify').pipe(
			Flag.withDescription('Minify output (pass --no-minify to disable)'),
			Flag.withDefault(true)
		),
		sourcemap: Flag.String('sourcemap').pipe(
			Flag.withDescription('Include sourcemaps in the output'),
			Flag.withDefault('both')
		),
		platform: Flag.Literals('platform', ['cloudflare_workers', 'browser', 'node', 'neutral']).pipe(
			Flag.withDescription(
				'Optional platform to target (options: cloudflare_workers, browser, node, neutral)'
			),
			Flag.withDefault('cloudflare_workers')
		),
		types: Flag.Boolean('types').pipe(
			Flag.withDescription('Include .d.ts types in output (pass --no-types to disable)'),
			Flag.withDefault(true)
		),
		external: Flag.String('external').pipe(
			Flag.withDescription('Packages to mark as external'),
			Flag.atLeast(0)
		),
	},
	Effect.fnUntraced(function* ({
		entrypoints,
		rootDir,
		format: rawFormats,
		ext,
		minify,
		sourcemap: rawSourcemap,
		platform,
		types,
		external,
	}) {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const parsedSourcemap = parseSourcemap(rawSourcemap)
		if (parsedSourcemap === undefined) {
			return yield* new CliUserError({
				message: `Invalid --sourcemap value "${rawSourcemap}" (expected both, linked, inline, external, true, or false)`,
			})
		}
		const sourcemap = yield* Schema.decodeEffect(SourcemapSchema)(parsedSourcemap).pipe(
			Effect.mapError((cause) => new CliUserError({ message: String(cause) }))
		)

		const entryPoints = entrypoints.map((d) =>
			path.join(
				Option.getOrElse(rootDir, () => '.'),
				d
			)
		)
		const formats = rawFormats.length > 0 ? rawFormats : (['esm'] as const)

		yield* fs
			.remove('./dist/', { force: true, recursive: true })
			.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		const esbuildMod = yield* Effect.tryPromise({
			try: () => import('esbuild'),
			catch: (cause) => new CliUserError({ message: `Failed to load esbuild: ${String(cause)}` }),
		})

		const externals =
			platform === 'cloudflare_workers'
				? [...external, 'node:events', 'node:async_hooks', 'node:buffer', 'cloudflare:test']
				: [...external]

		const buildFormats = Effect.forEach(
			formats,
			(outFormat) => {
				const { format, outExt } = Match.value(outFormat).pipe(
					Match.when('esm', () => ({
						format: 'esm' as const,
						outExt: Option.getOrElse(ext, () => '.mjs'),
					})),
					Match.when('cjs', () => ({
						format: 'cjs' as const,
						outExt: Option.getOrElse(ext, () => '.cjs'),
					})),
					Match.exhaustive
				)

				const opts: esbuild.BuildOptions = {
					entryPoints,
					outdir: './dist/',
					logLevel: 'warning',
					outExtension: { '.js': outExt },
					target: 'es2022',
					bundle: true,
					minify,
					format,
					sourcemap,
					treeShaking: true,
					external: externals,
					...(platform !== 'cloudflare_workers' ? { platform } : {}),
				}

				return Effect.tryPromise({
					try: () => esbuildMod.build(opts),
					catch: (cause) =>
						new CliUserError({ message: cause instanceof Error ? cause.message : String(cause) }),
				})
			},
			{ concurrency: 'unbounded' }
		)

		const buildTypes = types
			? execInherit('runx', ['build', 'bundle-lib-build-types', ...entryPoints])
			: Effect.void

		yield* Effect.all([buildTypes, buildFormats], { concurrency: 2 })
	})
).pipe(Command.withAlias('lib'), Command.withDescription('Bundle library with esbuild'))

const buildBundleLibTypesCmd = Command.make(
	'bundle-lib-build-types',
	{
		entrypoints: Argument.String('entrypoints').pipe(
			Argument.withDescription('Entrypoint(s) of the app. e.g. src/index.ts'),
			Argument.variadic({ min: 1 })
		),
	},
	Effect.fnUntraced(function* ({ entrypoints }) {
		const tsHelpers = yield* Effect.tryPromise({
			try: () => new TSHelpers().init(),
			catch: (cause) =>
				new CliUserError({ message: `Failed to load typescript: ${String(cause)}` }),
		})
		const tsCompOpts = {
			...tsHelpers.getTSConfig(),
			declaration: true,
			declarationMap: true,
			emitDeclarationOnly: true,
			noEmit: false,
			outDir: './dist/',
		} satisfies TSCompilerOptions

		tsHelpers.ts.createProgram([...entrypoints], tsCompOpts).emit()
	})
).pipe(
	Command.withDescription('Separate command to build types (so that we can run them concurrently)')
)

const buildBunCmd = Command.make(
	'bun',
	{
		entrypoints: Argument.String('entrypoints').pipe(
			Argument.withDescription('Entrypoint(s) of the app. e.g. src/index.ts'),
			Argument.variadic({ min: 1 })
		),
		format: Flag.Literals('format', ['esm', 'cjs']).pipe(
			Flag.withAlias('f'),
			Flag.withDescription('Formats to use (options: esm, cjs)'),
			Flag.atLeast(0)
		),
		minify: Flag.Boolean('minify').pipe(
			Flag.withDescription('Minify output (pass --no-minify to disable)'),
			Flag.withDefault(true)
		),
		sourcemap: Flag.Boolean('sourcemap').pipe(
			Flag.withDescription('Include sourcemaps (pass --no-sourcemap to disable)'),
			Flag.withDefault(true)
		),
	},
	Effect.fnUntraced(function* ({ entrypoints, format: rawFormats, minify, sourcemap }) {
		const fs = yield* FileSystem.FileSystem
		yield* fs
			.remove('./dist/', { force: true, recursive: true })
			.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		const formats = rawFormats.length > 0 ? rawFormats : (['esm'] as const)

		const buildFormats = Effect.forEach(
			formats,
			(fmt) =>
				Effect.gen(function* () {
					const distDir = `./dist/${fmt}`
					yield* Effect.tryPromise({
						try: () =>
							Bun.build({
								entrypoints: [...entrypoints],
								outdir: distDir,
								target: 'node',
								minify,
								format: fmt,
							}),
						catch: (cause) =>
							new CliUserError({ message: cause instanceof Error ? cause.message : String(cause) }),
					})

					const outExt = fmt === 'esm' ? '.mjs' : '.cjs'
					const jsFiles = yield* globFiles(`${distDir}/**/*.js`).pipe(
						Effect.mapError((cause) => new CliUserError({ message: cause.message }))
					)
					yield* Effect.forEach(jsFiles, (file) => fs.rename(file, file.replace(/\.js$/, outExt)), {
						concurrency: 16,
					}).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))
				}),
			{ concurrency: 'unbounded' }
		)

		yield* Effect.all(
			[execInherit('runx', ['build', 'bundle-lib-build-types', ...entrypoints]), buildFormats],
			{ concurrency: 2 }
		)

		const cleanupSourcemaps = Effect.gen(function* () {
			if (!sourcemap) {
				const files = yield* globFiles('dist/**/*.map')
				yield* Effect.forEach(files, (file) => fs.remove(file), { concurrency: 16 })
			}
		}).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		const cleanupBin = Effect.gen(function* () {
			const files = yield* globFiles('dist/bin/*.d.ts')
			yield* Effect.forEach(files, (file) => fs.remove(file), { concurrency: 16 })
		}).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

		yield* Effect.all([cleanupSourcemaps, cleanupBin], { concurrency: 2 })

		const binFiles = yield* globFiles('dist/bin/*').pipe(
			Effect.mapError((cause) => new CliUserError({ message: cause.message }))
		)
		if (binFiles.length === 0) {
			yield* fs
				.remove('dist/bin', { recursive: true, force: true })
				.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))
		}
	})
).pipe(Command.withDescription('Bundle with Bun'))

export const buildCmd = Command.make('build').pipe(
	Command.withDescription('Build Workers and packages'),
	Command.withSubcommands([
		buildCfCmd,
		buildViteCmd,
		buildWranglerCmd,
		buildTscCmd,
		buildBundleLibCmd,
		buildBundleLibTypesCmd,
		buildBunCmd,
	])
)
