import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { RequestMetric } from '@repo/metrics/metrics'

import { WorkersMetrics } from './services'

const sampleMetric = new RequestMetric({
	route: '/health',
	path: '/health',
	method: 'GET',
	status: 200,
	durationMs: 5,
})

describe('WorkersMetrics', () => {
	it.effect('writes data points into the provided dataset', () => {
		const points: AnalyticsEngineDataPoint[] = []
		return Effect.gen(function* () {
			const metrics = yield* WorkersMetrics
			yield* metrics.write(sampleMetric)
			expect(points).toStrictEqual([
				{
					indexes: ['http_request'],
					blobs: ['/health', '/health', 'GET'],
					doubles: [200, 5],
				},
			])
		}).pipe(
			Effect.provide(
				WorkersMetrics.layerFromEnv({
					WORKERS_METRICS: {
						writeDataPoint: (point?: AnalyticsEngineDataPoint) => {
							points.push(point ?? {})
						},
					},
				})
			)
		)
	})

	it.effect('is a no-op when WORKERS_METRICS is absent', () =>
		Effect.gen(function* () {
			const metrics = yield* WorkersMetrics
			yield* metrics.write(sampleMetric)
		}).pipe(Effect.provide(WorkersMetrics.layerFromEnv({})))
	)

	it.effect('swallows dataset write errors without failing the caller', () =>
		Effect.gen(function* () {
			const metrics = yield* WorkersMetrics
			yield* metrics.write(sampleMetric)
		}).pipe(
			Effect.provide(
				WorkersMetrics.layerFromEnv({
					WORKERS_METRICS: {
						writeDataPoint: () => {
							JSON.parse('{')
						},
					},
				})
			)
		)
	)
})
