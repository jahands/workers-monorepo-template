import { Hono } from 'hono'
import { describe, expect, test } from 'vitest'

describe('hono', () => {
	test('routes params and returns JSON', async () => {
		const app = new Hono().get('/users/:id', (c) => c.json({ id: c.req.param('id') }))

		const res = await app.request('https://example.com/users/42')
		expect(res.status).toBe(200)
		expect(await res.json()).toStrictEqual({ id: '42' })
	})

	test('runs middleware and onError handlers', async () => {
		const app = new Hono()
			.use('*', async (c, next) => {
				c.header('x-mw', '1')
				await next()
			})
			.onError((err, c) => c.json({ error: err.message }, 500))
			.get('/boom', () => {
				return Promise.reject(new Error('failed'))
			})

		const res = await app.request('https://example.com/boom')
		expect(res.status).toBe(500)
		expect(res.headers.get('x-mw')).toBe('1')
		expect(await res.json()).toStrictEqual({ error: 'failed' })
	})
})
