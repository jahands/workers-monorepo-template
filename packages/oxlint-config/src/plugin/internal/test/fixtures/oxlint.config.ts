import { defineConfig } from 'oxlint'

export default defineConfig({
	jsPlugins: [{ name: '@repo', specifier: '@repo/oxlint-config/rules' }],
	rules: {
		'@repo/no-cloudflare-test-env': 'error',
		'@repo/no-duplicate-type-value-imports': 'error',
		'@repo/no-throw-in-tests': 'error',
		'@repo/prefer-z-int': 'error',
	},
})
