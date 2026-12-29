import { defineConfig, pMap } from 'turbo-config'

import { getWorkspacePackages } from '@repo/tools/workspace'

import type { Pipeline } from 'turbo-config'

export default defineConfig(async () => {
	const packages = await getWorkspacePackages()
	const packageJsons = await pMap(packages, (pkg) => pkg.getPackageJson())

	const exportsBuiltOutputs = (pkg: (typeof packageJsons)[number]): boolean =>
		[pkg.exports, pkg.types].some((value) => {
			if (!value) {
				return false
			}
			const serialized = typeof value === 'string' ? value : JSON.stringify(value)
			return serialized.includes('dist/') || serialized.includes('build/')
		})

	const lintBuildPackages = packageJsons
		.flatMap((pkg) => {
			const deps: string[] = []
			if (pkg.scripts?.build && exportsBuiltOutputs(pkg)) {
				deps.push(`${pkg.name}#build`)
			}
			if (pkg.scripts?.['build:cf-types']) {
				deps.push(`${pkg.name}#build:cf-types`)
			}
			return deps
		})
		.sort()

	// Exclude test files so editing a test doesn't invalidate builds or deploys across dependents.
	const sourceInputs = ['$TURBO_DEFAULT$', '!**/*.{spec,test}.{ts,tsx}']

	const testDependsOn = ['build', 'build:cf-types', 'topo'] satisfies string[]

	const packageTests = Object.fromEntries(
		packageJsons.flatMap((pkg) => {
			if (
				!pkg.scripts?.test ||
				!pkg.scripts['build:cf'] ||
				!pkg.devDependencies?.['@cloudflare/test-server']
			) {
				return []
			}
			return [
				[
					`${pkg.name}#test`,
					{
						dependsOn: [...testDependsOn, 'build:cf'],
						outputLogs: 'new-only',
					} satisfies Pipeline,
				],
			]
		})
	)

	return {
		globalDependencies: ['**/.dev.vars'],
		globalEnv: ['CI', 'GITHUB_ACTIONS', 'VITEST'],
		globalPassThroughEnv: ['WRANGLER_LOG', 'FORCE_COLOR', 'RUNX_AOT', 'RUNX_NO_CACHE'],
		remoteCache: {
			// Enable if using Turbo Remote Cache
			enabled: false,
			signature: true,
		},
		ui: 'stream',
		tasks: {
			topo: {
				inputs: sourceInputs,
				dependsOn: ['^topo'],
			},
			build: {
				inputs: sourceInputs,
				dependsOn: ['^build', 'topo'],
				outputs: ['dist/**', '.wrangler/deploy/config.json'],
				outputLogs: 'new-only',
			},
			dev: {
				cache: false,
				dependsOn: ['build', 'topo'],
				interactive: true,
				persistent: true,
				outputLogs: 'new-only',
			},
			preview: {
				cache: false,
				dependsOn: ['build', 'topo'],
				interactive: true,
				persistent: true,
				outputLogs: 'new-only',
			},
			deploy: {
				inputs: sourceInputs,
				cache: false,
				dependsOn: ['build', 'topo'],
				env: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
				outputs: ['dist/**', '.cloudflare/output/**'],
				outputLogs: 'new-only',
			},
			'build:cf': {
				inputs: sourceInputs,
				dependsOn: ['build', 'topo'],
				outputs: ['.cloudflare/output/**'],
				outputLogs: 'new-only',
			},
			'build:cf-types': {
				inputs: sourceInputs,
				dependsOn: ['topo'],
				outputs: ['.cloudflare/types/**'],
				outputLogs: 'new-only',
			},
			'build:wrangler': {
				inputs: sourceInputs,
				dependsOn: ['build', 'topo'],
				outputLogs: 'new-only',
			},
			check: {
				dependsOn: ['check:types', 'check:workers-types', 'check:lint', 'topo'],
				outputLogs: 'new-only',
			},
			test: {
				dependsOn: testDependsOn,
				outputLogs: 'new-only',
			},
			...packageTests,
			'@repo/tools#test': {
				dependsOn: testDependsOn,
				outputLogs: 'new-only',
				// workspace.spec.ts reads every workspace package.json
				inputs: [
					'$TURBO_DEFAULT$',
					'$TURBO_ROOT$/**/package.json',
					'!$TURBO_ROOT$/**/node_modules/**',
				],
			} satisfies Pipeline,
			'check:ci': {
				dependsOn: [
					'//#check:turbo-config',
					'//#check:format',
					'//#check:deps',
					'//#check:changesets',
					'check:types',
					'check:workers-types',
					'//#check:lint:all',
					'test',
					'topo',
				],
				outputLogs: 'new-only',
			},
			'//#check:turbo-config': {
				outputLogs: 'new-only',
			},
			'//#check:changesets': {
				outputLogs: 'new-only',
			},
			'//#check:deps': {
				outputLogs: 'new-only',
			},
			'check:types': {
				dependsOn: ['build', 'build:cf-types', 'topo'],
				outputLogs: 'new-only',
			},
			'check:lint': {
				dependsOn: ['build', 'build:cf-types', 'topo'],
				outputLogs: 'new-only',
			},
			'check:workers-types': {
				dependsOn: ['build', 'topo'],
				outputLogs: 'new-only',
			},
			'//#check:lint:all': {
				dependsOn: lintBuildPackages,
				outputLogs: 'new-only',
			},
			'//#check:format': {
				dependsOn: [],
				outputLogs: 'new-only',
			},
			'fix:workers-types': {
				inputs: sourceInputs,
				dependsOn: ['topo'],
				outputs: ['worker-configuration.d.ts'],
				outputLogs: 'new-only',
			},
			'fix:format': {
				dependsOn: ['topo'],
				outputLogs: 'new-only',
			},
			'//#build': {
				dependsOn: ['^build'],
				outputLogs: 'new-only',
			},
		},
	}
})
