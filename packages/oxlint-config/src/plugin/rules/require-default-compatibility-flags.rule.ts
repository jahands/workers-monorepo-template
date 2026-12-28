import * as path from 'node:path'

import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const requireDefaultCompatibilityFlagsRule = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Require compatibilityFlags in cloudflare.config.ts to spread defaults.compatibilityFlags.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		return {
			before() {
				return path.basename(context.filename) === 'cloudflare.config.ts'
			},
			Property(node: ESTree.ObjectProperty) {
				if (keyName(node) !== 'compatibilityFlags') {
					return
				}

				const callback = findDefineWorkerConfigCallback(node)
				const spreadsDefaults =
					callback !== undefined &&
					node.value.type === 'ArrayExpression' &&
					node.value.elements.some(
						(element) =>
							element?.type === 'SpreadElement' &&
							isDefaultCompatibilityFlags(element.argument, callback)
					)
				if (spreadsDefaults) {
					return
				}

				context.report({
					node,
					message:
						'Spread defaults.compatibilityFlags into compatibilityFlags, e.g. defineWorkerConfig(({ defaults }) => ({ compatibilityFlags: [...defaults.compatibilityFlags, ...] })). Setting compatibilityFlags replaces the default flags.',
				})
			},
		}
	},
} satisfies Rule

type Callback = ESTree.ArrowFunctionExpression | ESTree.Function

function findDefineWorkerConfigCallback(node: ESTree.Node): Callback | undefined {
	let current = node.parent
	while (current !== undefined && current !== null) {
		if (
			(current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') &&
			current.parent.type === 'CallExpression' &&
			current.parent.callee.type === 'Identifier' &&
			current.parent.callee.name === 'defineWorkerConfig' &&
			current.parent.arguments[0] === current
		) {
			return current
		}

		current = current.parent
	}

	return undefined
}

function isDefaultCompatibilityFlags(node: ESTree.Node, callback: Callback) {
	if (node.type !== 'MemberExpression' || memberName(node) !== 'compatibilityFlags') {
		return false
	}

	const [param] = callback.params
	const { object } = node
	if (param?.type === 'Identifier') {
		return (
			object.type === 'MemberExpression' &&
			memberName(object) === 'defaults' &&
			object.object.type === 'Identifier' &&
			object.object.name === param.name
		)
	}

	if (param?.type !== 'ObjectPattern') {
		return false
	}

	const defaults = param.properties.find(
		(property) => property.type === 'Property' && keyName(property) === 'defaults'
	)
	return (
		defaults?.type === 'Property' &&
		defaults.value.type === 'Identifier' &&
		object.type === 'Identifier' &&
		object.name === defaults.value.name
	)
}

function keyName(node: ESTree.ObjectProperty | ESTree.BindingProperty) {
	if (node.key.type === 'Identifier' && !node.computed) {
		return node.key.name
	}

	return node.key.type === 'Literal' ? node.key.value : undefined
}

function memberName(node: ESTree.MemberExpression) {
	if (node.property.type === 'Identifier' && !node.computed) {
		return node.property.name
	}

	return node.property.type === 'Literal' ? node.property.value : undefined
}
