import { defineConfig } from 'oxlint'

export default defineConfig({
	jsPlugins: [{ name: '@repo', specifier: '@repo/oxlint-config/rules' }],
	rules: {
		'@repo/require-default-compatibility-flags': 'error',
	},
})
