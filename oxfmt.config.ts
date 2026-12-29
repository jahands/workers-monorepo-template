import { defineConfig } from 'oxfmt'

const importPathGroups = {
	workspace: ['@repo/**'],
	tilde: ['~/**'],
	at: ['@/**'],
	dotdot: ['..'],
	dotdotPath: ['../**'],
	dotPath: [
		'./{,i,in,ind,inde}',
		'./{[!i],i[!n],in[!d],ind[!e],inde[!x]}*',
		'./{[!i],i[!n],in[!d],ind[!e],inde[!x]}*/**',
	],
	dot: ['.'],
	dotIndex: ['./index'],
} satisfies Record<string, string[]>

const pathGroupNames = Object.keys(importPathGroups)

export default defineConfig({
	trailingComma: 'es5',
	tabWidth: 2,
	useTabs: true,
	semi: false,
	singleQuote: true,
	printWidth: 100,
	sortPackageJson: true,
	sortImports: {
		partitionBySideEffect: true,
		ignoreCase: true,
		newlinesBetween: false,
		customGroups: [
			...Object.entries(importPathGroups).flatMap(([name, elementNamePattern]) => [
				{ groupName: `value-${name}`, elementNamePattern, modifiers: ['value'] },
				{ groupName: `type-${name}`, elementNamePattern, modifiers: ['type'] },
			]),
			{ groupName: 'value-bun', elementNamePattern: ['bun:*'], modifiers: ['value'] },
			{ groupName: 'type-other', modifiers: ['type'] },
		],
		groups: [
			'value-builtin',
			['unknown', 'value-bun'],
			{ newlinesBetween: true },
			'value-workspace',
			{ newlinesBetween: true },
			'value-tilde',
			'value-at',
			{ newlinesBetween: true },
			'value-dotdot',
			'value-dotdotPath',
			'value-dotPath',
			'value-dot',
			'value-dotIndex',
			{ newlinesBetween: true },
			'type-other',
			...pathGroupNames.map((name) => `type-${name}`),
		],
	},
	overrides: [
		{
			files: ['*.jsonc', '*.code-workspace'],
			options: { trailingComma: 'none' },
		},
		{
			files: ['Justfile'],
			options: { useTabs: false },
		},
		{
			files: ['*.md'],
			options: { sortImports: false },
		},
	],
	ignorePatterns: [
		'.changeset/**',
		'.bun-build',
		'.claude/*.json',
		'.cursor/rules/**',
		'.agents/skills/**',
		'AGENTS.md',
		'CLAUDE.md',
		'**/.cache/**',
		'**/.cloudflare/**',
		'**/.nitro/**',
		'**/.output/**',
		'**/.tanstack/**',
		'**/dist/**',
		'*.lock',
		'turbo/generators/**/*.hbs',
		'pnpm-lock.yaml',
		'vite.config.ts.timestamp*',
		'vitest.config.ts.timestamp*',
		'worker-configuration.d.ts',
	],
})
