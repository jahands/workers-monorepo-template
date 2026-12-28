import { match, P } from 'ts-pattern'

import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const noCloudflareTestEnvRule = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow importing env from cloudflare:test.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		return {
			ImportDeclaration(node: ESTree.ImportDeclaration) {
				if (node.source.value !== 'cloudflare:test') {
					return
				}

				for (const specifier of node.specifiers) {
					match(specifier)
						.with(
							{
								type: 'ImportSpecifier',
								imported: P.union(
									{ type: 'Identifier', name: 'env' },
									{ type: 'Literal', value: 'env' }
								),
							},
							() => {
								context.report({
									node: specifier,
									message: 'Import env from cloudflare:workers instead of cloudflare:test.',
								})
							}
						)
						.otherwise(() => {})
				}
			},
		}
	},
} satisfies Rule
