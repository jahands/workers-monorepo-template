import { describe, expect } from 'vitest'

import { dedent, testSuite } from '../internal/test/suite.ts'

const { it } = testSuite()

describe('no-cloudflare-test-env', () => {
	it('reports env imports from cloudflare:test', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import { env } from 'cloudflare:test'
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-cloudflare-test-env)',
				message: 'Import env from cloudflare:workers instead of cloudflare:test.',
			},
		])
	})

	it('reports aliased env imports from cloudflare:test', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import { env as testEnv } from 'cloudflare:test'
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([
			{
				code: '@repo(no-cloudflare-test-env)',
				message: 'Import env from cloudflare:workers instead of cloudflare:test.',
			},
		])
	})

	it('allows non-env imports from cloudflare:test', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import { SELF } from 'cloudflare:test'
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows env imports from cloudflare:workers', async ({ h }) => {
		const result = await h.runOxlint([
			{
				filePath: 'main.ts',
				content: dedent(`
					import { env } from 'cloudflare:workers'
				`),
			},
		])

		expect(result.diagnostics).toStrictEqual([])
	})
})
