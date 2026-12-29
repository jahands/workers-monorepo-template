import * as CliError from 'effect/cli/CliError'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Path from 'effect/Path'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Schema from 'effect/Schema'

import { execCapture } from '../core/exec'
import { globFiles, readJsonUnknown } from '../core/fs-helpers'
import { resolveRepoRoot } from '../core/repo-paths'
import { MinimalPlatformLayer } from '../core/runtime'
import { decodePackageJson } from './package-json'

import type { GlobOptions } from '../core/fs-helpers'
import type { PackageJson } from './package-json'

export class WorkspaceError extends Schema.TaggedError<WorkspaceError>(
	'@repo/tools/workspace/WorkspaceError'
)('WorkspaceError', {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {
	override get [CliError.userMessage]() {
		return this.message
	}
}

const PnpmWorkspaceSchema = Schema.Struct({
	packages: Schema.Array(Schema.String),
})
const decodePnpmWorkspace = Schema.decodeUnknownEffect(PnpmWorkspaceSchema)

export type PnpmWorkspace = typeof PnpmWorkspaceSchema.Type

export type WorkspacePackage = {
	name: string
	path: string
	fullPath: string
	pkgJsonPath: string
	getPackageJson: () => Promise<PackageJson>
	getPackageJsonEffect: () => Effect.Effect<PackageJson, WorkspaceError>
}

export type WorkersProject = {
	packageName: string
	path: string
	fullPath: string
	cli: 'wrangler' | 'cf'
	configPath: string
	pkgJsonPath: string
	deployable: boolean
}

const DEFAULT_GLOB_IGNORES = [
	'**/.wrangler/**',
	'**/.cloudflare/**',
	'**/.astro/**',
	'**/node_modules/**',
	'**/.pnpm-store/**',
	'**/.pnp/**',
	'**/.pnp.js/**',
	'**/coverage/**',
	'**/.turbo/**',
	'/.turbo/**',
	'**/.vercel/**',
	'**/.next/**',
	'**/out/**',
	'**/dist/**',
	'**/dist2/**',
	'**/tmp/**',
	'**/.git/**',
	'/.git/**',
	'**/.nitro/**',
	'**/.output/**',
	'**/.tanstack/**',
] as const

export const globProjectFilesEffect = Effect.fnUntraced(function* (
	patterns: string | readonly string[],
	options?: GlobOptions,
	repoRootArg?: string
): Effect.fn.Return<
	string[],
	WorkspaceError,
	ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> {
	const repoRoot = repoRootArg ?? (yield* resolveRepoRoot)
	const files = yield* globFiles(patterns, {
		...options,
		cwd: repoRoot,
		ignore: [...DEFAULT_GLOB_IGNORES, ...(options?.ignore ?? [])],
	}).pipe(
		Effect.mapError(
			(cause) => new WorkspaceError({ message: 'Failed to glob workspace files', cause })
		)
	)

	if (files.length === 0) {
		return []
	}

	const nul = '\x00'
	const res = yield* execCapture('git', ['check-ignore', '-z', '--stdin'], {
		cwd: repoRoot,
		input: files.join(nul),
		nothrow: true,
	}).pipe(
		Effect.mapError((cause) => new WorkspaceError({ message: 'git check-ignore failed', cause }))
	)

	const ignoredFiles = new Set(res.stdout.trim().split(nul).filter(Boolean))
	return files.filter((file) => !ignoredFiles.has(file))
})

const readPnpmWorkspace = Effect.fnUntraced(function* (
	repoRoot: string
): Effect.fn.Return<PnpmWorkspace, WorkspaceError, FileSystem.FileSystem | Path.Path> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const workspaceYamlPath = path.join(repoRoot, 'pnpm-workspace.yaml')
	const content = yield* fs
		.readFileString(workspaceYamlPath)
		.pipe(
			Effect.mapError(
				(cause) => new WorkspaceError({ message: `Failed to read ${workspaceYamlPath}`, cause })
			)
		)
	const parsed = yield* Effect.tryPromise({
		try: async (): Promise<unknown> => {
			const { parse } = await import('yaml')
			return parse(content)
		},
		catch: (cause) =>
			new WorkspaceError({ message: `Failed to parse ${workspaceYamlPath}`, cause }),
	})
	return yield* decodePnpmWorkspace(parsed).pipe(
		Effect.mapError(
			(cause) => new WorkspaceError({ message: `Invalid ${workspaceYamlPath}`, cause })
		)
	)
})

const parsePackageJsonFile = Effect.fnUntraced(function* (
	pkgJsonAbsPath: string
): Effect.fn.Return<PackageJson, WorkspaceError, FileSystem.FileSystem> {
	const raw = yield* readJsonUnknown(pkgJsonAbsPath).pipe(
		Effect.mapError(
			(cause) => new WorkspaceError({ message: `Failed to read ${pkgJsonAbsPath}`, cause })
		)
	)
	return yield* decodePackageJson(raw).pipe(
		Effect.mapError(
			(cause) => new WorkspaceError({ message: `Invalid package.json at ${pkgJsonAbsPath}`, cause })
		)
	)
})

export const getWorkspacePackagesEffect = Effect.fnUntraced(function* (
	repoRootArg?: string
): Effect.fn.Return<
	WorkspacePackage[],
	WorkspaceError,
	FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
	const repoRoot = repoRootArg ?? (yield* resolveRepoRoot)
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const pnpmWorkspace = yield* readPnpmWorkspace(repoRoot)
	const packagePatterns = pnpmWorkspace.packages.map((pattern) => `${pattern}/package.json`)

	const packageJsons = yield* globProjectFilesEffect(
		packagePatterns,
		{
			dot: true,
			ignore: ['./package.json'],
		},
		repoRoot
	)

	const fsContext = yield* Effect.context<FileSystem.FileSystem>()
	const runWithFs = Effect.runPromiseWith(fsContext)
	const pkgs = yield* Effect.forEach(
		packageJsons,
		(pkgJsonPath) =>
			Effect.gen(function* () {
				const pkgJsonAbsPath = path.resolve(repoRoot, pkgJsonPath)
				const pkgJson = yield* parsePackageJsonFile(pkgJsonAbsPath)
				const dir = path.dirname(pkgJsonPath)
				const readPkgEffect = () =>
					parsePackageJsonFile(pkgJsonAbsPath).pipe(
						Effect.provideService(FileSystem.FileSystem, fs)
					)
				return {
					name: pkgJson.name,
					path: dir,
					fullPath: path.resolve(repoRoot, dir),
					pkgJsonPath: pkgJsonAbsPath,
					getPackageJson: () => runWithFs(parsePackageJsonFile(pkgJsonAbsPath)),
					getPackageJsonEffect: readPkgEffect,
				} satisfies WorkspacePackage
			}),
		{ concurrency: 16 }
	)

	return pkgs.sort((a, b) => a.path.localeCompare(b.path))
})

export const getWorkspacePackageEffect = Effect.fnUntraced(function* (
	name: string,
	repoRootArg?: string
): Effect.fn.Return<
	WorkspacePackage,
	WorkspaceError,
	FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
	const repoRoot = repoRootArg ?? (yield* resolveRepoRoot)
	const pkgs = yield* getWorkspacePackagesEffect(repoRoot)
	const pkg = pkgs.find((p) => p.name === name)
	if (!pkg) {
		return yield* new WorkspaceError({ message: `package ${name} not found` })
	}
	return pkg
})

export const getWorkersProjectsEffect = Effect.fnUntraced(function* (
	repoRootArg?: string
): Effect.fn.Return<
	WorkersProject[],
	WorkspaceError,
	FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
	const repoRoot = repoRootArg ?? (yield* resolveRepoRoot)
	const path = yield* Path.Path
	const pnpmWorkspace = yield* readPnpmWorkspace(repoRoot)
	const configPatterns = pnpmWorkspace.packages.flatMap((pattern) => [
		`${pattern}/wrangler.jsonc`,
		`${pattern}/cloudflare.config.ts`,
	])
	const configFiles = yield* globProjectFilesEffect(
		configPatterns,
		{
			dot: true,
			ignore: ['turbo/**'],
		},
		repoRoot
	)

	const projects = yield* Effect.forEach(
		configFiles,
		(configFile) =>
			Effect.gen(function* () {
				const dir = path.dirname(configFile)
				const pkgJsonPath = path.resolve(repoRoot, dir, 'package.json')
				const configPath = path.resolve(repoRoot, configFile)
				const cli: 'wrangler' | 'cf' =
					path.basename(configFile) === 'cloudflare.config.ts' ? 'cf' : 'wrangler'
				const pkgJson = yield* parsePackageJsonFile(pkgJsonPath)

				return {
					packageName: pkgJson.name,
					path: dir,
					fullPath: path.resolve(repoRoot, dir),
					cli,
					configPath,
					pkgJsonPath,
					deployable:
						pkgJson.scripts?.['deploy'] !== undefined ||
						pkgJson.scripts?.['deploy:wrangler'] !== undefined ||
						pkgJson.scripts?.['deploy:cf'] !== undefined,
				} satisfies WorkersProject
			}),
		{ concurrency: 16 }
	)

	const duplicates = projects.filter((p, i) => projects.findIndex((q) => q.path === p.path) !== i)
	if (duplicates.length > 0) {
		return yield* new WorkspaceError({
			message: `packages with both wrangler.jsonc and cloudflare.config.ts: ${duplicates.map((p) => p.path).join(', ')}`,
		})
	}

	return projects.sort((a, b) => a.path.localeCompare(b.path))
})

export interface WorkspaceService {
	readonly repoRoot: string
	readonly packages: Effect.Effect<WorkspacePackage[], WorkspaceError>
	readonly packageByName: (name: string) => Effect.Effect<WorkspacePackage, WorkspaceError>
	readonly workersProjects: Effect.Effect<WorkersProject[], WorkspaceError>
	readonly globFiles: (
		patterns: string | readonly string[],
		options?: GlobOptions
	) => Effect.Effect<string[], WorkspaceError>
}

export class Workspace extends Context.Service<Workspace, WorkspaceService>()(
	'@repo/tools/workspace/workspace'
) {
	static readonly layerNoDeps = Layer.effect(
		Workspace,
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
			const repoRoot = yield* resolveRepoRoot

			const provide = <A, E>(
				eff: Effect.Effect<
					A,
					E,
					FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
				>
			) =>
				eff.pipe(
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.provideService(Path.Path, path),
					Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
				)

			return Workspace.of({
				repoRoot,
				packages: provide(getWorkspacePackagesEffect(repoRoot)),
				packageByName: (name) => provide(getWorkspacePackageEffect(name, repoRoot)),
				workersProjects: provide(getWorkersProjectsEffect(repoRoot)),
				globFiles: (patterns, options) =>
					provide(globProjectFilesEffect(patterns, options, repoRoot)),
			})
		})
	)

	static readonly layer = this.layerNoDeps.pipe(Layer.provide(MinimalPlatformLayer))
}

const compatRuntime = ManagedRuntime.make(MinimalPlatformLayer)

export function getWorkspacePackages(repoRoot?: string): Promise<WorkspacePackage[]> {
	return compatRuntime.runPromise(getWorkspacePackagesEffect(repoRoot))
}

export function getWorkspacePackage(name: string): Promise<WorkspacePackage> {
	return compatRuntime.runPromise(getWorkspacePackageEffect(name))
}

export function getWorkersProjects(repoRoot?: string): Promise<WorkersProject[]> {
	return compatRuntime.runPromise(getWorkersProjectsEffect(repoRoot))
}

export function globProjectFiles(
	patterns: string | readonly string[],
	options?: GlobOptions,
	repoRoot?: string
): Promise<string[]> {
	return compatRuntime.runPromise(globProjectFilesEffect(patterns, options, repoRoot))
}
