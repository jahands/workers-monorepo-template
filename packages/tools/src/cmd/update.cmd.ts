import { Command } from '@commander-js/extra-typings'
import { cliError } from '@jahands/cli-tools'

import { getRepoRoot } from '../path'
import { updatePnpm } from '../update-pnpm'
import { readPackageJson } from '../workspace/package-json'

export const updateCmd = new Command('update')
	.description('Update things in the repo')
	.hook('preAction', () => {
		cd(getRepoRoot())
		$.verbose = true
		$.stdio = 'inherit'
		$.env.FORCE_COLOR = '1'
	})

updateCmd
	.command('deps')
	.description('Update dependencies via syncpack')
	.action(async () => {
		await $`run-update-deps`
	})

updateCmd
	.command('pnpm')
	.description('Update pnpm version')
	.action(async () => {
		await updatePnpm()
	})

updateCmd
	.command('turbo')
	.description('Update turbo version (must have clean working tree)')
	.action(async () => {
		const repoRoot = getRepoRoot()
		await $`pnpm dlx @turbo/codemod@latest update`
		echo(chalk.blue('updating @turbo/gen with syncpack...'))
		await $`pnpm syncpack update --dependencies @turbo/gen`
		await $`just fix --deps`

		const rootPkg = await readPackageJson(repoRoot)
		const turboVersion = rootPkg.devDependencies?.turbo
		if (!turboVersion) {
			throw cliError('Root package.json has no turbo devDependency')
		}

		const misePath = path.join(repoRoot, '.mise.toml')
		if (await fs.pathExists(misePath)) {
			const miseToml = await fs.readFile(misePath, 'utf8')
			const turboLine = /^(turbo\s*=\s*")(\d+\.\d+\.\d+)(")/m
			const currentVersion = miseToml.match(turboLine)?.[2]
			if (!currentVersion) {
				throw cliError('.mise.toml does not pin turbo as a plain `turbo = "x.y.z"` line')
			}

			if (currentVersion !== turboVersion) {
				echo(chalk.blue(`updating .mise.toml turbo ${currentVersion} -> ${turboVersion}...`))
				await fs.writeFile(misePath, miseToml.replace(turboLine, `$1${turboVersion}$3`))
				if (await which('mise', { nothrow: true })) {
					await $`mise up turbo`
				}
			}
		}
	})
