import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import * as R2Client from './r2-client'

describe('R2Client', () => {
	it.effect('returns Option.none on missing key', () =>
		Effect.gen(function* () {
			const bucket = {
				get: () => Promise.resolve(null),
			} as unknown as R2Bucket

			const client = R2Client.make(bucket)
			const res = yield* client.get('missing')
			expect(Option.isNone(res)).toBe(true)
		})
	)

	it.effect('classifies R2 error codes into retryable and non-retryable reasons', () =>
		Effect.gen(function* () {
			const bucket = {
				get: () => Promise.reject(new Error('get: Internal Error (10001)')),
				put: () => Promise.reject(new Error('put: Object Locked (10069)')),
			} as unknown as R2Bucket

			const client = R2Client.make(bucket)

			const internalErr = yield* Effect.flip(client.get('a'))
			expect(internalErr._tag).toBe('R2Error')
			expect(internalErr.reason._tag).toBe('InternalError')
			expect(internalErr.isRetryable).toBe(true)

			const lockedErr = yield* Effect.flip(client.put('a', 'value'))
			expect(lockedErr._tag).toBe('R2Error')
			expect(lockedErr.reason._tag).toBe('ObjectLockedError')
			expect(lockedErr.isRetryable).toBe(false)
		})
	)
})
