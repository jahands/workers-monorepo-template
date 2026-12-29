import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

export const TEST_SERVER_SUFFIX = '.test-server.spec.ts'

const LOCATION_FILTER = /:\d+$/
const UPDATE_MODES = new Set(['true', 'false', 'all', 'new', 'none'])
const NAME_PATTERN_FLAGS = new Set(['-t', '--testNamePattern', '--test-name-pattern'])

export interface Shard {
	readonly index: number
	readonly count: number
}

export interface BunTestArgs {
	readonly args: readonly string[]
	readonly shard: Option.Option<Shard>
	readonly passWithNoTests: Option.Option<boolean>
	readonly ignored: readonly string[]
}

// Vitest reads the argument after `-u`/`--update` as the update mode and treats `false` as `all`.
export function normalizeUpdateFlag(argv: readonly string[]): string[] {
	const out: string[] = []
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!
		if (arg === '-u=false' || arg === '--update=false') {
			out.push('--update=none')
		} else if (arg === '-u' || arg === '--update') {
			const next = argv[i + 1] ?? ''
			if (next === 'false') {
				out.push('--update=none')
				i++
			} else {
				out.push(UPDATE_MODES.has(next) ? arg : '--update=true')
			}
		} else {
			out.push(arg)
		}
	}
	return out
}

export function toBunTestArgs(argv: readonly string[]): BunTestArgs {
	const args: string[] = []
	const ignored: string[] = []
	let shard = Option.none<Shard>()
	let passWithNoTests = Option.none<boolean>()
	let namePattern = false

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!
		const eq = arg.startsWith('-') ? arg.indexOf('=') : -1
		const name = eq === -1 ? arg : arg.slice(0, eq)
		const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1)

		switch (name) {
			case '-t':
			case '--testNamePattern':
			case '--test-name-pattern': {
				const value = inlineValue ?? argv[++i]
				if (value !== undefined) {
					args.push('-t', value)
					namePattern = true
				}
				break
			}
			case '-u':
			case '--update': {
				const mode = inlineValue ?? (UPDATE_MODES.has(argv[i + 1] ?? '') ? argv[++i]! : 'true')
				if (mode === 'true' || mode === 'all') {
					args.push('--update-snapshots')
				} else if (mode !== 'false' && mode !== 'none') {
					ignored.push(inlineValue === undefined ? `${arg} ${mode}` : arg)
				}
				break
			}
			case '--bail': {
				const value = inlineValue ?? (/^\d+$/.test(argv[i + 1] ?? '') ? argv[++i] : undefined)
				args.push(value === undefined ? '--bail' : `--bail=${value}`)
				break
			}
			case '--passWithNoTests':
			case '--pass-with-no-tests': {
				const value =
					inlineValue ?? (argv[i + 1] === 'true' || argv[i + 1] === 'false' ? argv[++i] : 'true')
				passWithNoTests = Option.some(value === 'true')
				break
			}
			case '--shard': {
				const value = inlineValue ?? argv[++i] ?? ''
				const parts = value.split('/').map(Number)
				const [index = 0, count = 0] = parts
				if (
					parts.length === 2 &&
					Number.isInteger(index) &&
					Number.isInteger(count) &&
					index >= 1 &&
					index <= count
				) {
					shard = Option.some({ index, count })
				} else {
					ignored.push(inlineValue === undefined ? `${arg} ${value}` : arg)
				}
				break
			}
			default:
				if (arg.startsWith('-')) {
					ignored.push(arg)
				}
		}
	}

	if (Option.getOrElse(passWithNoTests, () => false) || namePattern) {
		args.push('--pass-with-no-tests')
	}
	return { args, shard, passWithNoTests, ignored }
}

export const selectShard = (
	files: readonly string[],
	shard: Option.Option<Shard>
): readonly string[] =>
	Option.match(shard, {
		onNone: () => files,
		onSome: ({ index, count }) =>
			Arr.sort(files, Order.String).filter((_, i) => i % count === index - 1),
	})

export const locationFilterFiles = Effect.fnUntraced(function* (argv: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	return yield* Effect.forEach(
		argv,
		(arg, i) => {
			if (
				arg.startsWith('-') ||
				NAME_PATTERN_FLAGS.has(argv[i - 1] ?? '') ||
				!LOCATION_FILTER.test(arg)
			) {
				return Effect.succeedNone
			}
			const file = path.resolve(arg.replace(LOCATION_FILTER, ''))
			return fs.stat(file).pipe(
				Effect.map((info) => (info.type === 'File' ? Option.some(file) : Option.none<string>())),
				Effect.catchReasons('PlatformError', {
					NotFound: () => Effect.succeedNone,
					BadResource: () => Effect.succeedNone,
				})
			)
		},
		{ concurrency: 'unbounded' }
	)
})

export const locationAt = (locations: ReadonlyArray<Option.Option<string>>, i: number) =>
	locations[i] ?? Option.none<string>()

export const withoutLines = (
	argv: readonly string[],
	locations: ReadonlyArray<Option.Option<string>>
): string[] =>
	argv.map((arg, i) =>
		Option.isSome(locationAt(locations, i)) ? arg.replace(LOCATION_FILTER, '') : arg
	)

export const ownLocationFilters = (
	argv: readonly string[],
	locations: ReadonlyArray<Option.Option<string>>,
	ownFiles: readonly string[],
	otherFiles: readonly string[]
): string[] =>
	argv.filter((_, i) =>
		Option.match(locationAt(locations, i), {
			onNone: () => true,
			onSome: (file) => ownFiles.includes(file) || !otherFiles.includes(file),
		})
	)

const decodeVitestList = Schema.decodeEffect(
	Schema.fromJsonString(Schema.Array(Schema.Struct({ file: Schema.String })))
)

// Config plugins may log to stdout before the JSON array, which starts on its own line.
export const parseVitestList = (stdout: string) => {
	const lines = stdout.split('\n')
	const start = lines.findIndex((line) => line === '[' || line === '[]')
	return decodeVitestList(start === -1 ? stdout : lines.slice(start).join('\n')).pipe(
		Effect.map((entries) => entries.map((entry) => entry.file))
	)
}
