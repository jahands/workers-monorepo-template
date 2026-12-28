import { describe, expect } from 'vitest'

import { testSuite } from '../internal/test/suite.ts'

import type { FixtureFile } from '../internal/test/suite.ts'

const { it } = testSuite()

const configFile = 'oxlint.require-default-compatibility-flags.config.ts'

const message =
	'Spread defaults.compatibilityFlags into compatibilityFlags, e.g. defineWorkerConfig(({ defaults }) => ({ compatibilityFlags: [...defaults.compatibilityFlags, ...] })). Setting compatibilityFlags replaces the default flags.'

function workerConfig(
	parameter: string,
	fields: string,
	filePath = 'cloudflare.config.ts'
): FixtureFile {
	return {
		filePath,
		content: `
			import { defineWorkerConfig } from '@repo/cloudflare-config'

			export default defineWorkerConfig((${parameter}) => ({
				name: 'fixture',
				${fields}
			}))
		`,
	}
}

describe('require-default-compatibility-flags', () => {
	it('reports compatibilityFlags that list the default flags instead of spreading them', async ({
		h,
	}) => {
		const result = await h.runOxlint(
			[workerConfig('', `compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],`)],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([
			{ code: '@repo(require-default-compatibility-flags)', message },
		])
	})

	it('reports compatibilityFlags that are not an array literal', async ({ h }) => {
		const result = await h.runOxlint(
			[workerConfig('{ defaults }', `compatibilityFlags: defaults.compatibilityFlags,`)],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([
			{ code: '@repo(require-default-compatibility-flags)', message },
		])
	})

	it('allows a spread of the destructured defaults', async ({ h }) => {
		const result = await h.runOxlint(
			[
				workerConfig(
					'{ defaults }',
					`compatibilityFlags: [...defaults.compatibilityFlags, 'enable_request_signal'],`
				),
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})

	it('allows a spread of the defaults on a named parameter', async ({ h }) => {
		const result = await h.runOxlint(
			[
				workerConfig(
					'c',
					`compatibilityFlags: [...c.defaults.compatibilityFlags, 'enable_request_signal'],`
				),
			],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})

	it('ignores files other than cloudflare.config.ts', async ({ h }) => {
		const result = await h.runOxlint(
			[workerConfig('', `compatibilityFlags: ['nodejs_compat'],`, 'vite.config.ts')],
			{ configFile }
		)

		expect(result.diagnostics).toStrictEqual([])
	})
})
