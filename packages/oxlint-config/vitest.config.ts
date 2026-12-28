import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		environment: 'node',
		isolate: false,
		// Concurrent tests share oxlint processes; see `oxlint` in src/plugin/internal/test/suite.ts.
		sequence: { concurrent: true },
	},
})
