import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

import type { FixtureFile } from '../internal/test/suite.ts'

const { it } = testSuite()

const configFile = 'oxlint.require-vitest-config.config.ts'

const message =
	'@repo/fixture has test files but no vitest config. Tests only run when vitest.config.ts or vitest.config.node.ts exists in the package.'

const vitestConfig: FixtureFile = {
	filePath: 'vitest.config.ts',
	content: dedent(`
		import { defineConfig } from 'vitest/config'

		export default defineConfig({ test: { environment: 'node' } })
	`),
}

const testFile: FixtureFile = {
	filePath: 'src/utils.spec.ts',
	content: dedent(`
		import { expect, it } from 'vitest'

		it('works', () => {
			expect(1).toBe(1)
		})
	`),
}

function packageJson(scripts: Record<string, string> = { test: 'run-vitest' }): FixtureFile {
	return {
		filePath: 'package.json',
		content: JSON.stringify({ name: '@repo/fixture', scripts }),
	}
}

describe('require-vitest-config', () => {
	it('reports each test file in the package', async ({ h }) => {
		const result = await h.runOxlint(
			[packageJson(), testFile, { filePath: 'src/other.test.ts', content: testFile.content }],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([
			{ code: '@repo(require-vitest-config)', message },
			{ code: '@repo(require-vitest-config)', message },
		])
	})

	it('allows test files when vitest.config.ts exists', async ({ h }) => {
		const result = await h.runOxlint([packageJson(), vitestConfig, testFile], { configFile })

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows test files when only vitest.config.node.ts exists', async ({ h }) => {
		const result = await h.runOxlint(
			[packageJson(), { ...vitestConfig, filePath: 'vitest.config.node.ts' }, testFile],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows packages that use another test runner', async ({ h }) => {
		const result = await h.runOxlint([packageJson({ test: 'run-bun-test' }), testFile], {
			configFile,
		})

		expect(result.diagnostics).toStrictEqual([])
	})

	it('ignores non-test files', async ({ h }) => {
		const result = await h.runOxlint(
			[
				packageJson(),
				{
					filePath: 'src/utils.ts',
					content: dedent(`
						export const add = (a: number, b: number) => a + b
					`),
				},
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})
})
