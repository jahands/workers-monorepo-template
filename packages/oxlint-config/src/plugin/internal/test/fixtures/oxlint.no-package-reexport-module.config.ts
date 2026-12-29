import { defineConfig } from 'oxlint'

export default defineConfig({
	jsPlugins: [{ name: '@repo', specifier: '@repo/oxlint-config/rules' }],
	rules: {
		'@repo/no-package-reexport-module': 'error',
	},
})
