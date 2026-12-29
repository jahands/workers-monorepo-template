import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		name: 'example-worker-echoback-node',
		environment: 'node',
		include: ['**/*.test-server.spec.ts'],
	},
})
