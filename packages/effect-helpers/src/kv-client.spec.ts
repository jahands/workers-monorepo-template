import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import * as KvClient from './kv-client'

describe('KvClient', () => {
	it.effect('returns Option.none for missing keys and Option.some for values', () =>
		Effect.gen(function* () {
			const store = new Map<string, string>([['k1', 'v1']])
			const ns = {
				get: (key: string) => Promise.resolve(store.get(key) ?? null),
			} as unknown as KVNamespace

			const client = KvClient.make(ns)
			expect(yield* client.get('k1')).toEqual(Option.some('v1'))
			expect(yield* client.get('missing')).toEqual(Option.none())
		})
	)

	it.effect('classifies HTTP status errors from KV binding', () =>
		Effect.gen(function* () {
			const ns = {
				get: () => Promise.reject(new Error('KV GET failed: 429 Too Many Requests')),
				put: () => Promise.reject(new Error('KV PUT failed: 413 Payload Too Large')),
			} as unknown as KVNamespace

			const client = KvClient.make(ns)

			const rateLimit = yield* Effect.flip(client.get('k'))
			expect(rateLimit.reason._tag).toBe('RateLimitError')
			expect(rateLimit.isRetryable).toBe(true)

			const tooLarge = yield* Effect.flip(client.put('k', 'v'))
			expect(tooLarge.reason._tag).toBe('PayloadTooLargeError')
			expect(tooLarge.isRetryable).toBe(false)
		})
	)
})
