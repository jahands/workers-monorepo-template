import { Hono } from 'hono'
import { expect, test } from 'vitest'

import { withMetrics } from './withMetrics'

import type { HonoApp } from '../types'

async function recordedRoutes(path: string): Promise<unknown[]> {
	const dataPoints: AnalyticsEngineDataPoint[] = []
	const app = new Hono<HonoApp>()
		.use('*', withMetrics())
		.use('/admin/*', async (c, next) => {
			if (c.req.header('authorization') === undefined) {
				return c.text('unauthorized', 401)
			}
			await next()
		})
		.get('/items/:id', (c) => c.text('item'))
		.get('/admin/stats', (c) => c.text('stats'))
		.all('*', (c) => c.text('fallback'))

	await app.request(path, undefined, {
		NAME: 'test-worker',
		ENVIRONMENT: 'VITEST',
		RELEASE: 'test',
		WORKERS_METRICS: { writeDataPoint: (point) => dataPoints.push(point ?? {}) },
	} satisfies HonoApp['Bindings'])
	return dataPoints.map((p) => p.blobs?.[0])
}

test.for([
	['/items/1', '/items/:id'],
	['/other', '/*'],
	['/admin/stats', '/admin/*'],
])('records the route that responded to %s', async ([path, route]) => {
	expect(await recordedRoutes(path)).toStrictEqual([route])
})
