import { describe, expect, it } from 'vitest'

import { http, HttpResponse, passthrough, setupOutboundMock } from './outbound-mock'

describe('outbound-mock', () => {
	it('matches exact URLs, path params, wildcards, and RegExp patterns', async () => {
		const mock = setupOutboundMock(
			http.get('https://example.com/exact', () => HttpResponse.text('exact-ok')),
			http.post('https://example.com/items/:id/action/:kind', ({ params }) =>
				HttpResponse.json({ id: params.id, kind: params.kind }, { status: 201 })
			),
			http.get('https://*.example.org/files/*', () => HttpResponse.text('wildcard-ok')),
			http.get(/\/regex\/\d+$/, () => HttpResponse.text('regex-ok'))
		)

		const exactRes = await mock.handle(new Request('https://example.com/exact?foo=bar'))
		expect(exactRes.status).toBe(200)
		expect(await exactRes.text()).toBe('exact-ok')

		const paramRes = await mock.handle(
			new Request('https://example.com/items/abc%201/action/run', { method: 'POST' })
		)
		expect(paramRes.status).toBe(201)
		expect(await paramRes.json()).toStrictEqual({ id: 'abc 1', kind: 'run' })

		const wildRes = await mock.handle(new Request('https://cdn.example.org/files/a/b.txt'))
		expect(await wildRes.text()).toBe('wildcard-ok')

		const regexRes = await mock.handle(new Request('https://any.test/regex/42'))
		expect(await regexRes.text()).toBe('regex-ok')
	})

	it('respects runtime .use() precedence, once option, and resetHandlers()', async () => {
		const mock = setupOutboundMock(
			http.get('https://example.com/val', () => HttpResponse.text('base'))
		)

		mock.use(
			http.get('https://example.com/val', () => HttpResponse.text('once-val'), { once: true })
		)

		expect(await (await mock.handle(new Request('https://example.com/val'))).text()).toBe(
			'once-val'
		)
		expect(await (await mock.handle(new Request('https://example.com/val'))).text()).toBe('base')

		mock.use(http.get('https://example.com/val', () => HttpResponse.text('override')))
		expect(await (await mock.handle(new Request('https://example.com/val'))).text()).toBe(
			'override'
		)

		mock.resetHandlers()
		expect(await (await mock.handle(new Request('https://example.com/val'))).text()).toBe('base')
	})

	it('supports HttpResponse.error(), passthrough(), and unhandled callbacks', async () => {
		const unhandled: string[] = []
		const mock = setupOutboundMock(
			http.get('https://example.com/fail', () => HttpResponse.error()),
			http.get('https://example.com/pass', () => passthrough())
		)
		mock.configure({
			onUnhandledRequest: (req) => {
				unhandled.push(`${req.method} ${req.url}`)
			},
		})

		await expect(mock.handle(new Request('https://example.com/fail'))).rejects.toThrow(
			'Failed to fetch'
		)

		const fallback = async () => HttpResponse.text('from-fallback')
		const passRes = await mock.handle(
			new Request('https://example.com/pass'),
			fallback as typeof globalThis.fetch
		)
		expect(await passRes.text()).toBe('from-fallback')

		const missRes = await mock.handle(new Request('https://example.com/miss'))
		expect(missRes.status).toBe(500)
		expect(unhandled).toStrictEqual(['GET https://example.com/miss'])
	})

	it('hooks and restores globalThis.fetch via listen() and close()', async () => {
		const origFetch = globalThis.fetch
		const mock = setupOutboundMock(
			http.get('https://outbound-test.invalid/ping', () => HttpResponse.text('pong'))
		)

		mock.listen({ onUnhandledRequest: 'error' })
		try {
			const res = await globalThis.fetch('https://outbound-test.invalid/ping')
			expect(await res.text()).toBe('pong')
		} finally {
			mock.close()
		}

		expect(globalThis.fetch).toBe(origFetch)
	})
})
