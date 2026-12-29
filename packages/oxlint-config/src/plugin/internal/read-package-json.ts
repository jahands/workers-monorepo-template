import * as fs from 'node:fs'
import * as Schema from 'effect/Schema'

import { PackageJson } from '@repo/tools/package/schema'

// oxlint rule visitors run synchronously.
// @effect-diagnostics-next-line schemaSync:off
const decodePackageJson = Schema.decodeUnknownSync(Schema.fromJsonString(PackageJson), {
	errors: 'all',
})

export function readPackageJson(pkgJsonPath: string): PackageJson {
	return decodePackageJson(fs.readFileSync(pkgJsonPath, 'utf8'))
}
