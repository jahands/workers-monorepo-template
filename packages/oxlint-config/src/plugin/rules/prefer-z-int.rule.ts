import { isMatching } from 'ts-pattern'

import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const preferZIntRule = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow z.number().int() in favor of the equivalent z.int().',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		return {
			CallExpression(node: ESTree.CallExpression) {
				if (!isZNumberIntCall(node)) {
					return
				}

				context.report({
					node: node.callee,
					message: 'Use z.int() instead of z.number().int().',
				})
			},
		}
	},
} satisfies Rule

const isZNumberIntCall = isMatching({
	callee: {
		type: 'MemberExpression',
		property: { type: 'Identifier', name: 'int' },
		object: {
			type: 'CallExpression',
			callee: {
				type: 'MemberExpression',
				property: { type: 'Identifier', name: 'number' },
				object: { type: 'Identifier', name: 'z' },
			},
		},
	},
})
