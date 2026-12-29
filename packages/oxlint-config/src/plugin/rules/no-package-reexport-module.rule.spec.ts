import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

const { it } = testSuite()

const configFile = 'oxlint.no-package-reexport-module.config.ts'

describe('no-package-reexport-module', () => {
	it('reports a module that re-exports several packages', async ({ h }) => {
		const result = await h.runOxlint(
			[
				{
					filePath: 'package.json',
					content: `{ "name": "fixture" }`,
				},
				{
					filePath: 'src/lib/deps.ts',
					content: dedent(`
						'use client'
						export * from 'zx'
						export type { Options } from 'zx'
						export { logger } from '@repo/logging'
					`),
				},
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-package-reexport-module)',
				message: `deps.ts only re-exports 'zx', '@repo/logging'. Import from 'zx', '@repo/logging' where it's used, and delete this file.`,
			},
		])
	})

	it('allows package entry points', async ({ h }) => {
		const result = await h.runOxlint(
			[
				{
					filePath: 'package.json',
					content: JSON.stringify({
						name: 'fixture',
						exports: {
							'./zx': './src/zx.ts',
							'./yaml': {
								import: './dist/yaml.mjs',
								require: { types: './dist/yaml.d.ts', default: './dist/yaml.cjs' },
							},
						},
					}),
				},
				{
					filePath: 'src/zx.ts',
					content: dedent(`
						export * from 'zx'
					`),
				},
				{
					filePath: 'src/yaml.ts',
					content: dedent(`
						export { default as YAML } from 'yaml'
					`),
				},
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows TanStack Start environment files', async ({ h }) => {
		const result = await h.runOxlint(
			[
				{
					filePath: 'package.json',
					content: `{ "name": "fixture" }`,
				},
				{
					filePath: 'src/lib/logger.server.ts',
					content: dedent(`
						export { logger } from '@repo/logging'
					`),
				},
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})
})
