import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Schedule from 'effect/Schedule'

import { CliUserError } from '../core/cli-error'
import { execCapture, execInherit } from '../core/exec'
import { timed } from '../core/time'
import { readPackageJson } from '../workspace/package-json'

const deployWranglerCmd = Command.make(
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
		sourcemaps: Flag.Boolean('sourcemaps').pipe(
			Flag.withDescription('Upload sourcemaps (pass --no-sourcemaps to disable)'),
			Flag.withDefault(true)
		),
		config: Flag.String('config').pipe(
			Flag.withAlias('c'),
			Flag.withDescription('Use specified wrangler config'),
			Flag.optional
		),
	},
	Effect.fnUntraced(function* ({ output, minify, sourcemaps, config }) {
		const fs = yield* FileSystem.FileSystem
		const pkgJson = yield* readPackageJson().pipe(
			Effect.mapError((cause) => new CliUserError({ message: cause.message }))
		)
		const gitShaRes = yield* execCapture('git', ['log', '-1', '--pretty=format:%h'])
		const release = `${pkgJson.version ?? '0.0.0'}-${gitShaRes.stdout.trim()}`

		if (output) {
			yield* fs
				.remove('./dist', { recursive: true, force: true })
				.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))
		}

		const args: string[] = [
			'deploy',
			'--var',
			`RELEASE:${release}`,
			'--var',
			'ENVIRONMENT:production',
		]

		if (Option.isSome(config)) args.push('--config', config.value)
		if (minify) args.push('--minify')
		if (output) args.push('--outdir', './dist')
		if (sourcemaps) args.push('--upload-source-maps')

		yield* Effect.retry(
			timed('wrangler deploy', execInherit('wrangler', args, { verbose: true })),
			Schedule.spaced(Duration.seconds(1)).pipe(Schedule.while(({ attempt }) => attempt <= 2))
		)
	})
).pipe(Command.withDescription('Deploy a Workers project with Wrangler'))

const deployCfCmd = Command.make(
	'cf',
	{},
	Effect.fnUntraced(function* () {
		const pkgJson = yield* readPackageJson().pipe(
			Effect.mapError((cause) => new CliUserError({ message: cause.message }))
		)
		const gitShaRes = yield* execCapture('git', ['log', '-1', '--pretty=format:%h'])
		const release = `${pkgJson.version ?? '0.0.0'}-${gitShaRes.stdout.trim()}`

		yield* Effect.retry(
			timed(
				'cf deploy',
				execInherit('cf', ['deploy'], {
					verbose: true,
					env: {
						RELEASE: release,
						ENVIRONMENT: 'production',
					},
				})
			),
			Schedule.spaced(Duration.seconds(1)).pipe(Schedule.while(({ attempt }) => attempt <= 2))
		)
	})
).pipe(Command.withDescription('Deploy a Workers project with the cf CLI'))

export const deployCmd = Command.make('deploy').pipe(
	Command.withDescription('Deploy Workers projects'),
	Command.withSubcommands([deployCfCmd, deployWranglerCmd])
)
