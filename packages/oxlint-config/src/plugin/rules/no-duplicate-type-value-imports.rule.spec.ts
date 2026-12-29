import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

const { it } = testSuite()

describe('no-duplicate-type-value-imports', () => {
	it('reports type imports for exports that are also imported as values', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import type { schema as DBSchema } from '../db.schema'
					import { schema } from '../db.schema'

					export const value = schema
					export type Value = DBSchema
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-duplicate-type-value-imports)',
				message:
					'Import schema once as a value; TypeScript can use the value import as a type too.',
			},
		])
	})

	it('reports inline type specifiers with matching value imports', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import { type schema as DBSchema, schema } from '../db.schema'

					export const value = schema
					export type Value = DBSchema
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-duplicate-type-value-imports)',
				message:
					'Import schema once as a value; TypeScript can use the value import as a type too.',
			},
		])
	})

	it('allows the same export name from different sources', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import type { schema as DBSchema } from '../db.schema'
					import { schema } from '../other-db.schema'

					export const value = schema
					export type Value = DBSchema
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows namespace type and value imports', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import type * as Types from './schema'
					import * as Values from './schema'

					export const value = Values.schema
					export type Value = Types.schema
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})
})
