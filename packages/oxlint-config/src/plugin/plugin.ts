import { definePlugin } from '@oxlint/plugins'

import { noCloudflareTestEnvRule } from './rules/no-cloudflare-test-env.rule.ts'
import { noDuplicateTypeValueImportsRule } from './rules/no-duplicate-type-value-imports.rule.ts'
import { noPackageReexportModuleRule } from './rules/no-package-reexport-module.rule.ts'
import { noThrowInTestsRule } from './rules/no-throw-in-tests.rule.ts'
import { preferZIntRule } from './rules/prefer-z-int.rule.ts'
import { requireDefaultCompatibilityFlagsRule } from './rules/require-default-compatibility-flags.rule.ts'
import { requireVitestConfigRule } from './rules/require-vitest-config.rule.ts'

import type { Plugin } from '@oxlint/plugins'

const plugin = definePlugin({
	meta: {
		name: '@repo',
	},
	rules: {
		'no-cloudflare-test-env': noCloudflareTestEnvRule,
		'no-duplicate-type-value-imports': noDuplicateTypeValueImportsRule,
		'no-package-reexport-module': noPackageReexportModuleRule,
		'no-throw-in-tests': noThrowInTestsRule,
		'prefer-z-int': preferZIntRule,
		'require-default-compatibility-flags': requireDefaultCompatibilityFlagsRule,
		'require-vitest-config': requireVitestConfigRule,
	},
} satisfies Plugin)

export default plugin
