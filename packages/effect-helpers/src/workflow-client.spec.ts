import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import * as WorkflowClient from './workflow-client'

describe('WorkflowClient', () => {
	it.effect('maps instance.not_found to Option.none on get()', () =>
		Effect.gen(function* () {
			const binding = {
				get: () => Promise.reject(new Error('(instance.not_found) Instance does not exist')),
			} as unknown as Workflow

			const client = WorkflowClient.make(binding, 'demo')
			const res = yield* client.get('missing-id')
			expect(Option.isNone(res)).toBe(true)
		})
	)

	it.effect('classifies instance.already_exists on create()', () =>
		Effect.gen(function* () {
			const binding = {
				create: () => Promise.reject(new Error('(instance.already_exists) Duplicate id')),
			} as unknown as Workflow

			const client = WorkflowClient.make(binding, 'demo')
			const err = yield* Effect.flip(client.create({ id: 'dup' }))
			expect(err._tag).toBe('WorkflowError')
			expect(err.reason._tag).toBe('InstanceAlreadyExistsError')
			expect(err.isRetryable).toBe(false)
		})
	)
})
