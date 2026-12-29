import fs from 'node:fs/promises'
import path from 'node:path'
import picomatch from 'picomatch'
import { parse as parseYaml } from 'yaml'
import * as z from 'zod'

const PnpmWorkspace = z.object({ packages: z.array(z.string()) })

export async function workspaceDirValidator(root: string, input: string): Promise<string | true> {
	const dir = path.posix.normalize(input.trim().replace(/\\/g, '/')).replace(/\/+$/, '')
	if (dir === '' || dir === '.' || dir.startsWith('..') || path.posix.isAbsolute(dir)) {
		return 'Must be a directory relative to the workspace root (e.g. apps, packages)'
	}

	const stat = await fs.stat(path.join(root, dir)).catch(() => undefined)
	if (!stat?.isDirectory()) {
		return `Directory "${dir}" does not exist in the workspace`
	}

	const workspace = PnpmWorkspace.parse(
		parseYaml(await fs.readFile(path.join(root, 'pnpm-workspace.yaml'), 'utf8'))
	)
	if (!picomatch(workspace.packages)(path.posix.join(dir, 'example'))) {
		return `Packages in "${dir}" are not matched by any pnpm-workspace.yaml pattern`
	}

	return true
}
