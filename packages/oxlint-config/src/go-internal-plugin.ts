import { definePlugin } from '@oxlint/plugins'
import goInternal from 'oxlint-plugin-go-internal'

import type { Plugin } from '@oxlint/plugins'

const plugin = definePlugin({
	meta: {
		name: 'go-internal',
	},
	// oxlint-plugin-go-internal bundles its own @oxlint/plugins types under pnpm GVS.
	rules: goInternal.rules as unknown as Plugin['rules'],
} satisfies Plugin)

export default plugin
