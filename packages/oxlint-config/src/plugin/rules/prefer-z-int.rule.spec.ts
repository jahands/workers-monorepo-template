import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

const { it } = testSuite()

describe('prefer-z-int', () => {
	it('reports z.number().int()', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import * as z from 'zod'

					export const Id = z.number().int()
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(prefer-z-int)',
				message: 'Use z.int() instead of z.number().int().',
			},
		])
	})

	it('allows z.number() without int()', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import * as z from 'zod'

					export const Ratio = z.number().min(0).max(1)
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows z.coerce.number().int()', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import * as z from 'zod'

					export const Id = z.coerce.number().int()
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})
})
