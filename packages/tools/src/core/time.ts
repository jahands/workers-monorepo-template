import * as Clock from 'effect/Clock'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'

import { ansi } from './ansi'

export const timed = <A, E, R>(
	description: string,
	effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
	Effect.gen(function* () {
		const start = yield* Clock.currentTimeMillis
		return yield* effect.pipe(
			Effect.onExit((exit) =>
				Clock.currentTimeMillis.pipe(
					Effect.flatMap((end) => {
						const elapsed = `${((end - start) / 1000).toFixed(3)}s`
						const label = Exit.isSuccess(exit)
							? ansi.blue(`${description} complete`)
							: ansi.red(`${description} failed`)
						return Console.log(`${label}: ${elapsed}`)
					})
				)
			)
		)
	})
