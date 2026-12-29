import * as fs from 'node:fs'

import { PackageJson } from '@repo/tools/package'

export function readPackageJson(pkgJsonPath: string): PackageJson {
	return PackageJson.parse(JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')))
}
