import { expect, it } from 'vitest'

import { http, HttpResponse, setupWorkerTestServer } from './test-server'

const worker = `
async function postThenGet() {
	const post = await fetch('https://upstream.test/', { method: 'POST', body: 'a'.repeat(50_000) })
	await post.text()
	const get = await fetch('https://upstream.test/', { signal: AbortSignal.timeout(5000) })
	return get.text()
}
export default {
	async fetch() {
		return Response.json(await Promise.all(Array.from({ length: 10 }, postThenGet)))
	},
}
`

const { server, network } = setupWorkerTestServer({
	workers: [
		{
			miniflareConfig: {
				name: 'post-then-get',
				compatibilityDate: '2026-06-04',
				manifest: {
					mainModule: 'index.js',
					modules: { 'index.js': { type: 'esm', contents: worker } },
				},
			},
		},
	],
})

it('answers requests that follow a POST whose handler left the body unread', async () => {
	const posts: Request[] = []
	network.use(
		http.post('https://upstream.test/', ({ request }) => {
			posts.push(request)
			return HttpResponse.text('posted')
		}),
		http.get('https://upstream.test/', () => HttpResponse.text('got'))
	)

	const res = await server.fetch('https://worker.test/')

	expect(await res.json()).toStrictEqual(Array.from({ length: 10 }, () => 'got'))
	expect((await posts[0]!.text()).length).toBe(50_000)
})
