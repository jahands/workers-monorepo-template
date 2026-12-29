import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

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
		setupFiles: [`${import.meta.dirname}/src/test/setup.ts`],
	},
})
