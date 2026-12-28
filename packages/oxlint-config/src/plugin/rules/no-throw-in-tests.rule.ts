import type { Context, ESTree, Rule, VisitorWithHooks } from '@oxlint/plugins'

export const noThrowInTestsRule = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow throw statements in test files.',
		},
		schema: [],
		messages: {},
	},
	createOnce(context: Context): VisitorWithHooks {
		return {
			before() {
				return isTestFile(context.filename)
			},
			ThrowStatement(node: ESTree.ThrowStatement) {
				context.report({
					node,
					message: 'Use assert from vitest instead of throwing errors in tests.',
				})
			},
		}
	},
} satisfies Rule

const TEST_FILE_PATTERN = /(?:^|\/)[^/]+\.(?:spec|test)\.[cm]?[jt]sx?$/

function isTestFile(filename: string) {
	return TEST_FILE_PATTERN.test(filename.replaceAll('\\', '/'))
}
