import { describe, expect, test } from 'vitest'

import { setupWorkerTestServer } from '@repo/test-helpers/test-server'

const { server } = setupWorkerTestServer({
	workers: [{ projectDir: `${import.meta.dirname}/../../..` }],
})

describe('example-worker-echoback (test-server)', () => {
	test('echoes GET request metadata from the built Worker', async () => {
		const res = await server.fetch('https://example.com/stuff?foo=bar', {
			headers: {
				'X-Test': 'true',
			},
		})
		expect(res.status).toBe(200)
		expect(await res.json()).toMatchObject({
			method: 'GET',
			path: '/stuff',
			host: 'example.com',
			hostname: 'example.com',
			body: null,
			headers: {
				'x-test': 'true',
			},
		})
	})

	test('echoes POST request body', async () => {
		const res = await server.fetch('https://example.com/echo', {
			method: 'POST',
			body: 'hello test-server',
		})
		expect(res.status).toBe(200)
		expect(await res.json()).toMatchObject({
			method: 'POST',
			path: '/echo',
			body: 'hello test-server',
		})
	})
})
