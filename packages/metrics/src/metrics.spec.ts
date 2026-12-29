import { describe, expect, it, vi } from 'vitest'

import { ErrorMetric, RequestMetric } from './global.metrics'
import { AEWriter, hasWorkersMetrics } from './metrics.pkg'

describe('AEWriter', () => {
	it('writes RequestMetric data points to WORKERS_METRICS', () => {
		const writeDataPoint = vi.fn()
		const writer = new AEWriter({ WORKERS_METRICS: { writeDataPoint } })

		writer.writeMetric(
			new RequestMetric({
				route: '/items/:id',
				path: '/items/42',
				method: 'GET',
				status: 200,
				durationMs: 12,
			})
		)

		expect(writeDataPoint).toHaveBeenCalledWith({
			indexes: ['http_request'],
			blobs: ['/items/:id', '/items/42', 'GET'],
			doubles: [200, 12],
		})
	})

	it('writes ErrorMetric data points to WORKERS_METRICS', () => {
		const writeDataPoint = vi.fn()
		const writer = new AEWriter({ WORKERS_METRICS: { writeDataPoint } })

		writer.writeMetric(
			new ErrorMetric({
				source: 'example-worker',
				error_type: 'timeout',
				error_name: 'TimeoutError',
				error_message: 'timed out',
			})
		)

		expect(writeDataPoint).toHaveBeenCalledWith({
			indexes: ['error'],
			blobs: ['example-worker', 'timeout', 'TimeoutError', 'timed out'],
			doubles: [],
		})
	})

	it('skips writing when WORKERS_METRICS is not configured', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const writer = new AEWriter({})
			expect(() =>
				writer.writeMetric(
					new RequestMetric({
						route: '/',
						path: '/',
						method: 'GET',
						status: 200,
						durationMs: 1,
					})
				)
			).not.toThrow()
		} finally {
			warn.mockRestore()
		}
	})
})

describe('hasWorkersMetrics()', () => {
	it('narrows objects with WORKERS_METRICS', () => {
		expect(hasWorkersMetrics({ WORKERS_METRICS: { writeDataPoint: () => {} } })).toBe(true)
		expect(hasWorkersMetrics({})).toBe(false)
		expect(hasWorkersMetrics(null)).toBe(false)
	})
})
