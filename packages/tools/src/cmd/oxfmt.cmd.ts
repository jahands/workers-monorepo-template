import { Command } from '@commander-js/extra-typings'

import { getRepoRoot } from '../path'

export const oxfmtCmd = new Command('oxfmt').description('Format and check code with oxfmt')

oxfmtCmd
	.command('format')
	.description('Format code with oxfmt')
	.option('--path <path>', 'Path to format')
	.action(async ({ path: filePath }) => {
		const repoRoot = getRepoRoot()
		const target = filePath ? path.relative(repoRoot, filePath) : '.'
		await $({ cwd: repoRoot, stdio: 'inherit' })`oxfmt -- ${target}`
	})

oxfmtCmd
	.command('check')
	.description('Check code formatting with oxfmt')
	.action(async () => {
		const repoRoot = getRepoRoot()
		await $({ cwd: repoRoot, stdio: 'inherit' })`oxfmt --check .`
	})
