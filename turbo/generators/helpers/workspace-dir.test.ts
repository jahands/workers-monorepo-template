import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { workspaceDirValidator } from './workspace-dir'

describe('workspaceDirValidator', () => {
	let root: string

	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-dir-'))
		await fs.writeFile(
			path.join(root, 'pnpm-workspace.yaml'),
			['packages:', '  - apps/*', '  - packages/*', ''].join('\n')
		)
		for (const dir of ['apps', 'packages', 'docs']) {
			await fs.mkdir(path.join(root, dir), { recursive: true })
		}
	})

	afterAll(async () => {
		await fs.rm(root, { recursive: true, force: true })
	})

	it('accepts existing directories matched by a workspace pattern', async () => {
		await expect(workspaceDirValidator(root, 'apps')).resolves.toBe(true)
		await expect(workspaceDirValidator(root, 'packages')).resolves.toBe(true)
		await expect(workspaceDirValidator(root, './apps/')).resolves.toBe(true)
	})

	it('rejects directories that do not exist', async () => {
		await expect(workspaceDirValidator(root, 'apps2')).resolves.toBe(
			'Directory "apps2" does not exist in the workspace'
		)
	})

	it('rejects directories outside the workspace patterns', async () => {
		await expect(workspaceDirValidator(root, 'docs')).resolves.toBe(
			'Packages in "docs" are not matched by any pnpm-workspace.yaml pattern'
		)
	})

	it('rejects empty, absolute, and parent paths', async () => {
		for (const input of ['', '.', '/apps', '../apps', 'apps/../..']) {
			await expect(workspaceDirValidator(root, input)).resolves.toBe(
				'Must be a directory relative to the workspace root (e.g. apps, packages)'
			)
		}
	})
})
