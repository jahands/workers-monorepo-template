import { $ } from 'zx'

import { catchError, onProcSuccess } from '../helpers/proc'
import { slugifyText } from '../helpers/slugify'

import type { PlopTypes } from '@turbo/gen'
import type { Answers } from '../answers'

export function pnpmFix(answers: Answers, _config: unknown, _plop: PlopTypes.NodePlopAPI) {
	return new Promise((resolve, reject) => {
		console.log('🌀 running pnpm fix...')

		$({
			cwd: answers.turbo.paths.root,
			nothrow: true,
		})`bun runx fix --deps && pnpm install && bun runx fix --format && pnpm -F ${slugifyText(answers.name)} build:cf-types && FIX_OXLINT=1 pnpm -F ${slugifyText(answers.name)} check:lint`
			.then(onProcSuccess('pnpm fix', resolve, reject))
			.catch(catchError(reject))
	})
}
