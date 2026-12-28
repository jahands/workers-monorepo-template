import { getConfig } from '@repo/oxlint-config'

import type { OxlintConfig } from 'oxlint'

const config = getConfig()

export function getTanstackConfig() {
	return {
		...config,
		plugins: [...config.plugins, 'react'],
		rules: {
			...config.rules,
			'react/rules-of-hooks': 'error',
			'react/exhaustive-deps': 'error',
			// React Compiler adoption is separate from Hooks enforcement.
			'react/immutability': 'off',
			'react/preserve-manual-memoization': 'off',
			'react/purity': 'off',
			'react/refs': 'off',
			'react/set-state-in-effect': 'off',
			'react/static-components': 'off',
		},
		ignorePatterns: [...config.ignorePatterns, 'src/routeTree.gen.ts'],
	} as const satisfies OxlintConfig
}
