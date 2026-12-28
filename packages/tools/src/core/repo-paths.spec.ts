import nodePath from 'node:path'
import { describe, expect, it } from 'vitest'

import { getRepoRoot } from './repo-paths'

describe('getRepoRoot()', () => {
	it('returns the root of the repo', async () => {
		expect(await getRepoRoot()).toBe(nodePath.resolve(import.meta.dirname, '../../../..'))
	})
})
