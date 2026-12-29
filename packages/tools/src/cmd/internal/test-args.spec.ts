import { describe, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'

import {
	locationFilterFiles,
	normalizeUpdateFlag,
	ownLocationFilters,
	parseVitestList,
	selectShard,
	toBunTestArgs,
	withoutLines,
} from './test-args'

const files = new Set(['/repo/src/a.spec.ts', '/repo/src/b.test-server.spec.ts'])
const fileSystemLayer = FileSystem.layerNoop({
	stat: (path) =>
		files.has(path) || path === '/repo/src'
			? Effect.succeed({ type: files.has(path) ? 'File' : 'Directory' } as FileSystem.File.Info)
			: Effect.fail(
					PlatformError.systemError({
						_tag: 'NotFound',
						module: 'FileSystem',
						method: 'stat',
						pathOrDescriptor: path,
					})
				),
})
const platformLayer = Layer.mergeAll(fileSystemLayer, Path.layer)

describe('normalizeUpdateFlag()', () => {
	it('keeps the argument after a bare -u as a filter and turns update mode false into none', () => {
		expect(normalizeUpdateFlag(['-u', 'src/a.spec.ts', '--update', 'none'])).toStrictEqual([
			'--update=true',
			'src/a.spec.ts',
			'--update',
			'none',
		])
		expect(normalizeUpdateFlag(['-u', 'false', '--update=false', 'src'])).toStrictEqual([
			'--update=none',
			'--update=none',
			'src',
		])
	})
})

describe('location filters', () => {
	it.effect('count only existing files, never a directory or the value after -t', () =>
		Effect.gen(function* () {
			const own = '/repo/src/a.spec.ts:3'
			const other = '/repo/src/b.test-server.spec.ts:7'
			const argv = [own, other, '/repo/src:3', '-t', other, '/repo/missing.spec.ts:7']
			const locations = yield* locationFilterFiles(argv)
			expect(locations).toStrictEqual([
				Option.some('/repo/src/a.spec.ts'),
				Option.some('/repo/src/b.test-server.spec.ts'),
				Option.none(),
				Option.none(),
				Option.none(),
				Option.none(),
			])
			expect(withoutLines(argv, locations)).toStrictEqual([
				'/repo/src/a.spec.ts',
				'/repo/src/b.test-server.spec.ts',
				'/repo/src:3',
				'-t',
				other,
				'/repo/missing.spec.ts:7',
			])
			expect(
				ownLocationFilters(
					argv,
					locations,
					['/repo/src/a.spec.ts'],
					['/repo/src/b.test-server.spec.ts']
				)
			).toStrictEqual([own, '/repo/src:3', '-t', other, '/repo/missing.spec.ts:7'])
		}).pipe(Effect.provide(platformLayer))
	)
})

describe('toBunTestArgs()', () => {
	it('translates name, update and bail flags and drops positional filters', () => {
		expect(
			toBunTestArgs([
				'src/a.test-server.spec.ts',
				'-t',
				'adds',
				'-u',
				'--bail=2',
				'--passWithNoTests',
			])
		).toStrictEqual({
			args: ['-t', 'adds', '--update-snapshots', '--bail=2', '--pass-with-no-tests'],
			shard: Option.none(),
			passWithNoTests: Option.some(true),
			ignored: [],
		})
		expect(toBunTestArgs(['-t=adds', '--bail', '3', 'src']).args).toStrictEqual([
			'-t',
			'adds',
			'--bail=3',
			'--pass-with-no-tests',
		])
	})

	it('translates snapshot update modes', () => {
		expect(toBunTestArgs(['--update=none']).args).toStrictEqual([])
		expect(toBunTestArgs(['-u', 'all']).args).toStrictEqual(['--update-snapshots'])
		expect(toBunTestArgs(['--update=new']).ignored).toStrictEqual(['--update=new'])
		expect(toBunTestArgs(['-u', 'new']).ignored).toStrictEqual(['-u new'])
	})

	it('parses --shard and --passWithNoTests and reports flags bun test has no equivalent for', () => {
		expect(toBunTestArgs(['--shard=2/3', '--reporter=verbose', '--coverage', 'src'])).toStrictEqual(
			{
				args: [],
				shard: Option.some({ index: 2, count: 3 }),
				passWithNoTests: Option.none(),
				ignored: ['--reporter=verbose', '--coverage'],
			}
		)
		for (const shard of ['4/3', '1.5/2', '1/2/3']) {
			expect(toBunTestArgs(['--shard', shard]).ignored).toStrictEqual([`--shard ${shard}`])
		}
		expect(toBunTestArgs(['--passWithNoTests=false']).passWithNoTests).toStrictEqual(
			Option.some(false)
		)
		expect(toBunTestArgs(['--passWithNoTests', 'false', 'src']).passWithNoTests).toStrictEqual(
			Option.some(false)
		)
	})
})

describe('parseVitestList()', () => {
	it.effect('skips plugin output printed before the JSON array and fails on anything else', () =>
		Effect.gen(function* () {
			const stdout = 'plugin [info] ready\n[\n  {\n    "file": "/pkg/src/a.spec.ts"\n  }\n]\n'
			expect(yield* parseVitestList(stdout)).toStrictEqual(['/pkg/src/a.spec.ts'])
			expect(yield* parseVitestList('[]\n')).toStrictEqual([])
			expect((yield* Effect.flip(parseVitestList('error: config failed\n')))._tag).toBe(
				'SchemaError'
			)
		})
	)
})

describe('selectShard()', () => {
	it('deals sorted files round-robin so every file lands in exactly one shard', () => {
		const files = ['/d.ts', '/a.ts', '/c.ts', '/b.ts', '/e.ts']
		expect(
			[1, 2].map((index) => selectShard(files, Option.some({ index, count: 2 })))
		).toStrictEqual([
			['/a.ts', '/c.ts', '/e.ts'],
			['/b.ts', '/d.ts'],
		])
	})
})
