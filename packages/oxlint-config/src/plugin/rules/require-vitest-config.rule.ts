import * as fs from 'node:fs'
import * as path from 'node:path'

import { findPackageJson } from '../internal/find-package-json.ts'
import { readPackageJson } from '../internal/read-package-json.ts'

import type { Context, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const requireVitestConfigRule = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Require a vitest config in packages that contain test files.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		let packageName: string | null = null

		return {
			before() {
				packageName = null
				if (!isTestFile(context.filename)) {
					return false
				}

				packageName = getPackageMissingVitestConfig(context.filename)
				return packageName !== null
			},
			Program() {
				if (packageName === null) {
					return
				}

				context.report({
					loc: {
						line: 1,
						column: 0,
					},
					message: `${packageName} has test files but no vitest config. Tests only run when vitest.config.ts or vitest.config.node.ts exists in the package.`,
				})
			},
		}
	},
} satisfies Rule

const VITEST_CONFIG_FILES = ['vitest.config.ts', 'vitest.config.node.ts']
const TEST_FILE_PATTERN = /(?:^|\/)[^/]+\.(?:spec|test)\.[cm]?[jt]sx?$/

function isTestFile(filename: string) {
	return TEST_FILE_PATTERN.test(filename.replaceAll('\\', '/'))
}

const packageCache = new Map<string, string | null>()

function getPackageMissingVitestConfig(filename: string) {
	const pkgJsonPath = findPackageJson(filename)
	if (pkgJsonPath === null) {
		return null
	}

	const cached = packageCache.get(pkgJsonPath)
	if (cached !== undefined) {
		return cached
	}

	const packageName = readPackageMissingVitestConfig(pkgJsonPath)
	packageCache.set(pkgJsonPath, packageName)
	return packageName
}

function readPackageMissingVitestConfig(pkgJsonPath: string) {
	const packageRoot = path.dirname(pkgJsonPath)
	if (VITEST_CONFIG_FILES.some((config) => fs.existsSync(path.join(packageRoot, config)))) {
		return null
	}

	const pkgJson = readPackageJson(pkgJsonPath)

	// Packages that opt into another test runner don't need a vitest config.
	if (usesAlternateTestRunner(pkgJson.scripts?.test)) {
		return null
	}

	return pkgJson.name
}

const ALTERNATE_TEST_RUNNERS = ['run-bun-test']

function usesAlternateTestRunner(testScript: string | undefined) {
	if (testScript === undefined) {
		return false
	}

	return ALTERNATE_TEST_RUNNERS.some((runner) => testScript.includes(runner))
}
