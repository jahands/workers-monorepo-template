import Table from 'cli-table3'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as Match from 'effect/Match'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as semver from 'semver'

import { ansi } from '../core/ansi'
import { CliUserError, ProcessExitError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { readJsonUnknown, writeJson } from '../core/fs-helpers'
import { resolveRepoRoot } from '../core/repo-paths'
import { decodePackageJson } from './package-json'
import { globProjectFilesEffect } from './workspace'

import type * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'

type UpdateResult = {
	type: string
	updated: number
	failed: number
	files: string[]
	errors: string[]
}

const SemverSchema = Schema.String.pipe(Schema.check(Schema.isPattern(/^\d+\.\d+\.\d+$/)))
const NpmRegistryPnpmResponse = Schema.Struct({
	_id: Schema.Literal('pnpm'),
	name: Schema.Literal('pnpm'),
	'dist-tags': Schema.Struct({
		latest: SemverSchema,
	}),
	versions: Schema.Record(Schema.String, Schema.Unknown),
})
type NpmRegistryPnpmResponse = typeof NpmRegistryPnpmResponse.Type
const decodeNpmRegistryPnpm = Schema.decodeUnknownEffect(NpmRegistryPnpmResponse)

// Keep pnpm on 12.x even if npm's `latest` dist-tag still points at 11.x.
const MIN_PNPM_MAJOR = 12

const resolveTargetVersion = Effect.fnUntraced(function* (
	pnpm: NpmRegistryPnpmResponse
): Effect.fn.Return<string, CliUserError> {
	const latest = pnpm['dist-tags'].latest
	if (semver.major(latest) >= MIN_PNPM_MAJOR) {
		return latest
	}

	const newest = semver.maxSatisfying(Object.keys(pnpm.versions), `^${MIN_PNPM_MAJOR}.0.0`)
	if (!newest) {
		return yield* new CliUserError({
			message: `No stable pnpm ${MIN_PNPM_MAJOR}.x release found in the npm registry`,
		})
	}

	yield* Console.log(
		ansi.yellow(`pnpm@latest is ${latest}, using newest ${MIN_PNPM_MAJOR}.x instead`)
	)
	return newest
})

const updatePackageJsonFiles = Effect.fnUntraced(function* (
	repoRoot: string,
	newVersion: string
): Effect.fn.Return<
	UpdateResult,
	CliUserError,
	FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
	const path = yield* Path.Path
	const result: UpdateResult = {
		type: 'package.json',
		updated: 0,
		failed: 0,
		files: [],
		errors: [],
	}

	const packageJsonFiles = yield* globProjectFilesEffect(
		'**/package.json',
		{ ignore: ['turbo/generators/**'] },
		repoRoot
	).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))

	for (const file of packageJsonFiles) {
		const filePath = path.join(repoRoot, file)
		const outcome = yield* Effect.gen(function* () {
			const raw = yield* readJsonUnknown(filePath)
			const packageJson = yield* decodePackageJson(raw).pipe(
				Effect.mapError((cause) => new CliUserError({ message: cause.message }))
			)
			if (packageJson.packageManager?.startsWith('pnpm@')) {
				const currentVersion = packageJson.packageManager.replace('pnpm@', '')
				if (currentVersion !== newVersion) {
					yield* Console.log(ansi.blue(`Updating ${file} packageManager to pnpm@${newVersion}`))
					yield* writeJson(filePath, { ...packageJson, packageManager: `pnpm@${newVersion}` }, 2)
					return true
				}
			}
			return false
		}).pipe(Effect.result)

		if (outcome._tag === 'Success') {
			if (outcome.success) {
				result.updated++
				result.files.push(file)
			}
		} else {
			result.failed++
			result.errors.push(`Failed to update ${file}: ${String(outcome.failure)}`)
		}
	}

	return result
})

const updateMiseTomlFiles = Effect.fnUntraced(function* (
	repoRoot: string,
	newVersion: string
): Effect.fn.Return<
	UpdateResult,
	CliUserError,
	FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const result: UpdateResult = {
		type: 'mise.toml',
		updated: 0,
		failed: 0,
		files: [],
		errors: [],
	}

	const miseTomlFiles = yield* globProjectFilesEffect(
		'**/{.mise.toml,mise.toml}',
		undefined,
		repoRoot
	).pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))
	let rootPinned = false

	for (const file of miseTomlFiles) {
		const filePath = path.join(repoRoot, file)
		const outcome = yield* Effect.gen(function* () {
			const content = yield* fs.readFileString(filePath)
			if (!/^pnpm\s*=/m.test(content)) {
				return false
			}
			if (file === '.mise.toml') {
				rootPinned = true
			}
			const pnpmLine = /^(pnpm\s*=\s*")(\d+\.\d+\.\d+)(")/m
			const currentVersion = content.match(pnpmLine)?.[2]
			if (!currentVersion) {
				return yield* new CliUserError({
					message: 'pnpm entry is not a plain `pnpm = "x.y.z"` line',
				})
			}
			if (currentVersion !== newVersion) {
				yield* Console.log(ansi.blue(`Updating ${file} to pnpm@${newVersion}`))
				yield* fs.writeFileString(filePath, content.replace(pnpmLine, `$1${newVersion}$3`))
				return true
			}
			return false
		}).pipe(Effect.result)

		if (outcome._tag === 'Success') {
			if (outcome.success) {
				result.updated++
				result.files.push(file)
			}
		} else {
			result.failed++
			result.errors.push(`Failed to update ${file}: ${String(outcome.failure)}`)
		}
	}

	if (!rootPinned) {
		result.failed++
		result.errors.push('Root .mise.toml does not pin pnpm')
	}

	return result
})

export const updatePnpm = Effect.fnUntraced(function* () {
	const repoRoot = yield* resolveRepoRoot
	const httpClient = yield* HttpClient.HttpClient
	yield* Console.log('Checking for pnpm updates...')

	const res = yield* httpClient
		.execute(HttpClientRequest.get('https://registry.npmjs.org/pnpm'))
		.pipe(
			Effect.mapError(
				(cause) => new CliUserError({ message: `Failed to fetch pnpm registry: ${cause.message}` })
			)
		)
	if (res.status < 200 || res.status >= 300) {
		return yield* new CliUserError({
			message: `Failed to fetch pnpm registry: ${res.status}`,
		})
	}
	const body = yield* res.json.pipe(
		Effect.mapError(
			(cause) =>
				new CliUserError({ message: `Failed to parse pnpm registry JSON: ${cause.message}` })
		)
	)

	const pnpm = yield* decodeNpmRegistryPnpm(body).pipe(
		Effect.mapError(
			(cause) =>
				new CliUserError({ message: `Unexpected pnpm registry response: ${String(cause)}` })
		)
	)
	const latest = yield* resolveTargetVersion(pnpm)
	yield* Console.log(ansi.blue(`Latest pnpm version: ${latest}`))

	const results: UpdateResult[] = [
		yield* updateMiseTomlFiles(repoRoot, latest),
		yield* updatePackageJsonFiles(repoRoot, latest),
	]

	const table = new Table({
		head: [
			ansi.whiteBright('File Type'),
			ansi.whiteBright('Updated'),
			ansi.whiteBright('Failed'),
			ansi.whiteBright('Status'),
		],
	})

	let totalUpdated = 0
	let totalFailed = 0
	for (const result of results) {
		totalUpdated += result.updated
		totalFailed += result.failed

		const status = Match.value(result).pipe(
			Match.when(
				(r) => r.failed > 0,
				() => ansi.red('Failed')
			),
			Match.when(
				(r) => r.updated > 0,
				() => ansi.green('Updated')
			),
			Match.orElse(() => ansi.gray('No changes'))
		)

		table.push([result.type, result.updated.toString(), result.failed.toString(), status])
	}

	for (const result of results) {
		if (result.errors.length > 0) {
			yield* Console.log(ansi.red(`\nErrors in ${result.type}:`))
			for (const err of result.errors) {
				yield* Console.log(ansi.red(`  ${err}`))
			}
		}
	}

	if (totalFailed > 0) {
		yield* Console.log(ansi.red('\nFailed to update some files. See errors above.'))
		yield* Console.log(`\n${table.toString()}`)
		return yield* new ProcessExitError({ exitCode: 1 })
	}

	if (totalUpdated > 0) {
		const miseWhich = yield* execCapture('which', ['mise'], { nothrow: true })
		if (miseWhich.exitCode === 0) {
			yield* Console.log(ansi.blue('\nRunning mise up...'))
			yield* execInherit('mise', ['up'], { cwd: repoRoot })
		}

		yield* Console.log(ansi.blue('Fixing formatting...'))
		yield* execCapture('runx', ['fix', '--format'], { cwd: repoRoot })

		yield* Console.log(ansi.green(`\nSuccessfully updated pnpm to ${latest}`))
	} else {
		yield* Console.log(ansi.green(`\nNo pnpm updates needed, already on ${latest}`))
	}

	yield* Console.log(`\n${table.toString()}`)
})
