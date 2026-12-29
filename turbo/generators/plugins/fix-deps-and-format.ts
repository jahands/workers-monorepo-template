import { $ } from 'zx'

import { catchError, onProcSuccess } from '../helpers/proc'

import type { PlopTypes } from '@turbo/gen'
import type { Answers } from '../answers'

// Order matters: run syncpack with bun before pnpm install to avoid verifyDepsBeforeRun on new workspace packages.
export function fixDepsAndFormat(answers: Answers, _config: unknown, _plop: PlopTypes.NodePlopAPI) {
	return new Promise((resolve, reject) => {
		console.log('🌀 running fix --deps, pnpm install, fix --format')

		$({
			cwd: answers.turbo.paths.root,
			nothrow: true,
		})`bun runx fix --deps && pnpm install && bun runx fix --format`
			.then(onProcSuccess('fix deps/install/format', resolve, reject))
			.catch(catchError(reject))
	})
}
