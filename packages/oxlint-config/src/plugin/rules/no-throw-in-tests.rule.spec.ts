import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

const { it } = testSuite()

describe('no-throw-in-tests', () => {
	it('reports throw statements in test files', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.spec.ts',
				content: dedent(`
					throw new Error('Expected a value')
				`),
			},
			{
				filePath: 'main.test.tsx',
				content: dedent(`
					throw err
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-throw-in-tests)',
				message: 'Use assert from vitest instead of throwing errors in tests.',
			},
			{
				code: '@repo(no-throw-in-tests)',
				message: 'Use assert from vitest instead of throwing errors in tests.',
			},
		])
	})

	it('allows throw statements outside test files', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					throw new Error('Expected a value')
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})
})
