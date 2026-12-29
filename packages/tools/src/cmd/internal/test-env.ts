import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'

import { ProcessEnv } from '../../core/process-env'
import { resolveRepoRoot } from '../../core/repo-paths'

export type TestEnv = Record<string, string | undefined>

export interface TestEnvs {
	readonly vitest: TestEnv
	readonly testServer: TestEnv
}

export const testEnvs = Effect.gen(function* () {
	const host = yield* ProcessEnv
	const path = yield* Path.Path
	const vitest: TestEnv = {
		PATH: [
			path.resolve('node_modules/.bin'),
			path.join(yield* resolveRepoRoot, 'node_modules/.bin'),
			host.PATH ?? '',
		].join(':'),
		NODE_COMPILE_CACHE:
			host.NODE_COMPILE_CACHE ??
			(host.HOME ? path.join(host.HOME, '.cache/node-compile-cache') : undefined),
	}

	return {
		vitest,
		// CI's FORCE_COLOR adds ANSI codes to server.getLogs(), and Bun defaults import.meta.env.DEV
		// to true unless DEV is set, whereas test-server tests run against production-built Workers.
		testServer: { ...vitest, FORCE_COLOR: '0', DEV: host.DEV ?? '' },
	} satisfies TestEnvs
})
