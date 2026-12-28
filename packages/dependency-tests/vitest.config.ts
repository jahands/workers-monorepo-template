import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [
		cloudflareTest({
			remoteBindings: false,
			miniflare: {
				compatibilityDate: '2026-06-04',
				compatibilityFlags: ['nodejs_compat'],
				bindings: {
					ENVIRONMENT: 'VITEST',
				},
			},
		}),
	],
	test: {
		isolate: false,
		exclude: [...configDefaults.exclude, '**/*.test-server.spec.ts'],
		maxWorkers: 3,
	},
})
