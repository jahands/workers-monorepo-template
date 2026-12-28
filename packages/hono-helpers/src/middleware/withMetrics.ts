import { routePath } from 'hono/route'

import { AEWriter } from '@repo/metrics'
import { RequestMetric } from '@repo/metrics/metrics'

import type { Context, Next } from 'hono'
import type { HonoApp } from '../types'

export function withMetrics<T extends HonoApp>(): (ctx: Context<T>, next: Next) => Promise<void> {
	return async (c: Context<T>, next: Next): Promise<void> => {
		const startTime = c.var.requestStartTime ?? Date.now()
		const metrics = new AEWriter(c.env)
		c.set('metrics', metrics)

		try {
			await next()
		} finally {
			metrics.writeMetric(
				new RequestMetric({
					// After next(), routePath(c) is the route of the handler or middleware that responded.
					route: routePath(c),
					path: c.req.path,
					method: c.req.method,
					status: c.res.status,
					durationMs: Date.now() - startTime,
				})
			)
		}
	}
}
