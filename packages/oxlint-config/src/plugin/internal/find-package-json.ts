import * as path from 'node:path'
import * as pkg from 'empathic/package'

// Cache every visited directory so subsequent files skip the filesystem walk.
const dirCache = new Map<string, string | null>()

export function findPackageJson(filename: string): string | null {
	const dir = path.dirname(filename)
	const cached = dirCache.get(dir)
	if (cached !== undefined) {
		return cached
	}

	const pkgJsonPath = pkg.up({ cwd: dir }) ?? null
	dirCache.set(dir, pkgJsonPath)
	if (pkgJsonPath !== null) {
		dirCache.set(path.dirname(pkgJsonPath), pkgJsonPath)
	}

	return pkgJsonPath
}
