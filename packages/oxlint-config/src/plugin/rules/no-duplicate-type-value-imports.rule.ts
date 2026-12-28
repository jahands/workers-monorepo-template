import { match } from 'ts-pattern'

import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const noDuplicateTypeValueImportsRule = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Disallow importing the same module export separately as both a type and a value.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		const importsBySource = new Map<string, Map<string, ImportedSymbol>>()

		return {
			Program() {
				importsBySource.clear()
			},
			ImportDeclaration(node: ESTree.ImportDeclaration) {
				const sourceImports = getSourceImports(importsBySource, node.source.value)

				for (const specifier of node.specifiers) {
					if (specifier.type !== 'ImportSpecifier') {
						continue
					}

					const importedName = getSpecifierKey(specifier)
					const importedSymbol = getImportedSymbol(sourceImports, importedName)

					if (getSpecifierKind(node, specifier) === 'type') {
						importedSymbol.typeSpecifiers.push(specifier)
					} else {
						importedSymbol.valueSpecifiers.push(specifier)
					}
				}
			},
			'Program:exit'() {
				for (const sourceImports of importsBySource.values()) {
					for (const importedSymbol of sourceImports.values()) {
						if (importedSymbol.valueSpecifiers.length === 0) {
							continue
						}

						for (const specifier of importedSymbol.typeSpecifiers) {
							context.report({
								node: specifier,
								message: `Import ${importedSymbol.importedName} once as a value; TypeScript can use the value import as a type too.`,
							})
						}
					}
				}
			},
		}
	},
} satisfies Rule

interface ImportedSymbol {
	importedName: string
	typeSpecifiers: ESTree.ImportSpecifier[]
	valueSpecifiers: ESTree.ImportSpecifier[]
}

function getSourceImports(
	importsBySource: Map<string, Map<string, ImportedSymbol>>,
	source: string
) {
	let sourceImports = importsBySource.get(source)
	if (sourceImports) {
		return sourceImports
	}

	sourceImports = new Map()
	importsBySource.set(source, sourceImports)
	return sourceImports
}

function getImportedSymbol(sourceImports: Map<string, ImportedSymbol>, importedName: string) {
	let importedSymbol = sourceImports.get(importedName)
	if (importedSymbol) {
		return importedSymbol
	}

	importedSymbol = {
		importedName,
		typeSpecifiers: [],
		valueSpecifiers: [],
	}
	sourceImports.set(importedName, importedSymbol)
	return importedSymbol
}

function getSpecifierKey(specifier: ESTree.ImportSpecifier) {
	return match(specifier)
		.with(
			{ type: 'ImportSpecifier', imported: { type: 'Identifier' } },
			({ imported }) => imported.name
		)
		.with(
			{ type: 'ImportSpecifier', imported: { type: 'Literal' } },
			({ imported }) => imported.value
		)
		.exhaustive()
}

function getSpecifierKind(node: ESTree.ImportDeclaration, specifier: ESTree.ImportSpecifier) {
	return node.importKind === 'type' ? 'type' : (specifier.importKind ?? 'value')
}
