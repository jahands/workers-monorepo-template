import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [
		cloudflareTest({
			remoteBindings: false,
			config: true,
			miniflare: {
				bindings: {
					ENVIRONMENT: 'VITEST',
				},
			},
		}),
	],
	test: {
		exclude: [...configDefaults.exclude, '**/*.test-server.spec.ts'],
		setupFiles: [`${import.meta.dirname}/src/test/setup.ts`],
	},
})
