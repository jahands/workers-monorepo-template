import * as fs from 'node:fs'
import * as path from 'node:path'
import { match, P } from 'ts-pattern'

import { findPackageJson } from '../internal/find-package-json.ts'

import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const noPackageReexportModuleRule = {
	meta: {
		type: 'suggestion',
		docs: {
			description:
				'Disallow modules that only re-export other packages, unless they are package entry points.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		return {
			Program(node: ESTree.Program) {
				const sources = getReexportedPackages(node)
				if (sources === null || isExempt(context.filename)) {
					return
				}

				const packages = sources.map((source) => `'${source}'`).join(', ')
				context.report({
					node,
					message: `${path.basename(context.filename)} only re-exports ${packages}. Import from ${packages} where it's used, and delete this file.`,
				})
			},
		}
	},
} satisfies Rule

function getReexportedPackages(program: ESTree.Program) {
	const sources = new Set<string>()
	for (const statement of program.body) {
		if (statement.type === 'ExpressionStatement' && statement.directive !== undefined) {
			continue
		}

		const source = match(statement)
			.with(
				{
					type: P.union('ExportAllDeclaration', 'ExportNamedDeclaration'),
					source: { value: P.string },
				},
				({ source }) => source.value
			)
			.otherwise(() => undefined)
		if (source === undefined || !isPackageSpecifier(source)) {
			return null
		}

		sources.add(source)
	}

	return sources.size === 0 ? null : [...sources]
}

function isPackageSpecifier(source: string) {
	return !['.', '/', '~/', '@/', '#'].some((prefix) => source.startsWith(prefix))
}

// TanStack Start's import protection keys off these suffixes, so the re-export is load-bearing.
const ENVIRONMENT_FILE_PATTERN = /\.(?:server|client)\.[cm]?[jt]sx?$/

function isExempt(filename: string) {
	if (ENVIRONMENT_FILE_PATTERN.test(filename)) {
		return true
	}

	const pkgJsonPath = findPackageJson(filename)
	if (pkgJsonPath === null) {
		return false
	}

	return getEntryPointPatterns(pkgJsonPath).some((pattern) =>
		pattern.test(stripExtension(filename))
	)
}

const entryPointCache = new Map<string, RegExp[]>()

function getEntryPointPatterns(pkgJsonPath: string) {
	const cached = entryPointCache.get(pkgJsonPath)
	if (cached !== undefined) {
		return cached
	}

	const packageRoot = path.dirname(pkgJsonPath)
	const pkgJson: unknown = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
	const exportsField =
		typeof pkgJson === 'object' && pkgJson !== null && 'exports' in pkgJson
			? pkgJson.exports
			: undefined

	const patterns = collectStrings(exportsField).map((target) => {
		const sourcePath = stripExtension(
			path.join(packageRoot, target.replace(/^(?:\.\/)?dist\//, 'src/'))
		)
		const escaped = sourcePath.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')
		return new RegExp(`^${escaped}$`)
	})

	entryPointCache.set(pkgJsonPath, patterns)
	return patterns
}

function collectStrings(value: unknown): string[] {
	if (typeof value === 'string') {
		return [value]
	}
	if (typeof value === 'object' && value !== null) {
		return Object.values(value).flatMap(collectStrings)
	}
	return []
}

function stripExtension(filePath: string) {
	return filePath.replace(/(?:\.d)?\.[cm]?[jt]sx?$/, '')
}
