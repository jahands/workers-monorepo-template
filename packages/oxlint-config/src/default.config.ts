import { defineConfig } from 'oxlint'

import type { OxlintConfig } from 'oxlint'

export { defineConfig }

export function getConfig() {
	return {
		plugins: ['typescript', 'import', 'unicorn'],
		env: {
			builtin: true,
			es2018: true,
		},
		jsPlugins: [
			{
				name: '@repo',
				specifier: '@repo/oxlint-config/rules',
			},
			{
				name: 'go-internal',
				specifier: '@repo/oxlint-config/go-internal',
			},
		],
		ignorePatterns: [
			'.astro/**',
			'.cache/**',
			'.cloudflare/**',
			'.next/**',
			'.nitro/**',
			'.output/**',
			'.pnp.js/**',
			'.pnp/**',
			'.pnpm-store/**',
			'.tanstack/**',
			'.turbo/**',
			'.vercel/**',
			'.wrangler/**',
			'coverage/**',
			'dist/**',
			'node_modules/**',
			'out/**',
			'worker-configuration.d.ts',
		],
		rules: {
			'@repo/no-cloudflare-test-env': 'error',
			'@repo/no-duplicate-type-value-imports': 'error',
			'@repo/no-package-reexport-module': 'error',
			'@repo/no-throw-in-tests': 'error',
			'@repo/prefer-z-int': 'error',
			'@repo/require-default-compatibility-flags': 'error',
			'@repo/require-vitest-config': 'error',

			'go-internal/boundaries': 'error',

			'@typescript-eslint/no-floating-promises': 'warn',
			'import/no-named-as-default': 'warn',
			'import/no-named-as-default-member': 'warn',
			'import/no-duplicates': 'warn',
			'no-var': 'error',
			'prefer-rest-params': 'error',
			'prefer-spread': 'error',
			'eslint/prefer-const': 'warn',
			'@typescript-eslint/ban-ts-comment': 'off',
			'@typescript-eslint/no-empty-object-type': 'off',
			'typescript/await-thenable': 'off',
			'@typescript-eslint/no-explicit-any': 'off',
			'no-unused-vars': [
				'warn',
				{
					argsIgnorePattern: '^_',
					varsIgnorePattern: '^_',
				},
			],
			'@typescript-eslint/consistent-type-imports': [
				'warn',
				{
					prefer: 'type-imports',
				},
			],
			'@typescript-eslint/explicit-function-return-type': 'off',
			'@typescript-eslint/array-type': [
				'warn',
				{
					default: 'array-simple',
				},
			],
			'no-empty': 'warn',
		},
		overrides: [
			{
				files: ['tailwind.config.ts', 'postcss.config.mjs'],
				rules: {
					'@typescript-eslint/no-require-imports': 'off',
				},
			},
			{
				files: ['**/vite*.config*.{ts,mts,js,mjs}', '**/vitest*.config*.{ts,mts,js,mjs}'],
				rules: {
					'no-restricted-globals': [
						'error',
						{
							name: '__dirname',
							message: "Use import.meta.dirname; Vite's native config loader runs configs as ESM.",
						},
						{
							name: '__filename',
							message: "Use import.meta.filename; Vite's native config loader runs configs as ESM.",
						},
					],
					'import/extensions': ['error', 'always', { ignorePackages: true }],
				},
			},
		],
	} as const satisfies OxlintConfig
}
