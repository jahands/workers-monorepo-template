import { describe, expect, it } from '@effect/vitest'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'

import { transientRetry } from './retry'

describe('transientRetry', () => {
	it.effect('retries retryable errors up to 3 times', () =>
		Effect.gen(function* () {
			let attempts = 0
			const fiber = yield* Effect.forkChild(
				Effect.suspend(() => {
					attempts++
					return Effect.fail({ isRetryable: true })
				}).pipe(Effect.retry(transientRetry), Effect.flip)
			)

			yield* TestClock.adjust('10 seconds')
			yield* Fiber.join(fiber)
			expect(attempts).toBe(4)
		})
	)

	it.effect('does not retry non-retryable errors', () =>
		Effect.gen(function* () {
			let attempts = 0
			yield* Effect.suspend(() => {
				attempts++
				return Effect.fail({ isRetryable: false })
			}).pipe(Effect.retry(transientRetry), Effect.flip)

			expect(attempts).toBe(1)
		})
	)
})
