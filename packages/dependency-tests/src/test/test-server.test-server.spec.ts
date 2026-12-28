import { describe, expect, test } from 'vitest'

import { http, HttpResponse, setupWorkerTestServer } from '@repo/test-helpers/test-server'

const worker = `
import { DurableObject, WorkflowEntrypoint } from 'cloudflare:workers'

export class Counter extends DurableObject {
	run = crypto.randomUUID()
	ping() {
		return this.run
	}
}

export class Sleeper extends WorkflowEntrypoint {
	async run(event, step) {
		await step.sleep('wait', '1 hour')
		return step.do('work', async () => ({ at: 'end' }))
	}
}

async function upstream() {
	try {
		const res = await fetch('https://upstream.test/')
		return { status: res.status, body: await res.text() }
	} catch (e) {
		return { thrown: String(e) }
	}
}

export default {
	async fetch(req, env) {
		const { pathname, searchParams } = new URL(req.url)
		const id = searchParams.get('id')
		switch (pathname) {
			case '/upstream':
				return Response.json(await upstream())
			case '/ping':
				return Response.json(await env.COUNTER.getByName(id).ping())
			case '/create':
				try {
					await env.SLEEPER.create({ id })
					return Response.json({ created: true })
				} catch (e) {
					return Response.json({ created: false, isError: e instanceof Error, message: e.message })
				}
			case '/status':
				return Response.json(await (await env.SLEEPER.get(id)).status())
			case '/terminate':
				await (await env.SLEEPER.get(id)).terminate()
				return Response.json({})
		}
	},
}
`

const { server, network } = setupWorkerTestServer({
	workers: [
		{
			miniflareConfig: {
				name: 'fixture',
				compatibilityDate: '2026-06-04',
				env: {
					COUNTER: { type: 'durable-object', worker: 'fixture', exportName: 'Counter' },
					SLEEPER: {
						type: 'workflow',
						name: 'sleeper',
						worker: 'fixture',
						exportName: 'Sleeper',
					},
				},
				exports: {
					Counter: { type: 'durable-object', storage: 'sqlite' },
					Sleeper: { type: 'workflow', name: 'sleeper' },
				},
				manifest: {
					mainModule: 'index.js',
					modules: { 'index.js': { type: 'esm', contents: worker } },
				},
			},
		},
	],
})

const fixture = server.getWorker('fixture')

async function call(path: string): Promise<unknown> {
	const res = await server.fetch(`https://fixture.test${path}`)
	expect(res.status).toBe(200)
	return res.json()
}

describe('outbound requests', () => {
	test('mocks outbound fetch and turns HttpResponse.error() into a 500', async () => {
		network.use(http.get('https://upstream.test/', () => HttpResponse.text('ok')))
		expect(await call('/upstream')).toStrictEqual({ status: 200, body: 'ok' })

		network.use(http.get('https://upstream.test/', () => HttpResponse.error()))
		expect(await call('/upstream')).toMatchObject({ status: 500 })
	})
})

describe('evictDurableObject()', () => {
	test('restarts a running object', async () => {
		const run = await call('/ping?id=a')
		expect(await call('/ping?id=a')).toBe(run)

		await fixture.evictDurableObject('Counter', { name: 'a' })

		expect(await call('/ping?id=a')).not.toBe(run)
	})

	test('throws for an object that is not running', async () => {
		await expect(fixture.evictDurableObject('Counter', { name: 'never' })).rejects.toThrow(
			'Cannot evict Durable Object: it is not currently running.'
		)
	})
})

describe('Workflows', () => {
	test('introspectWorkflow disables sleeps and waits for completion', async () => {
		await using workflow = await fixture.introspectWorkflow('Sleeper')
		await workflow.modifyAll(async (m) => m.disableSleeps())
		await call('/create?id=during')

		const instances = await workflow.get()
		expect(instances).toHaveLength(1)
		await instances[0]!.waitForStatus('complete')
	})

	test('introspectWorkflowInstance returns step results', async () => {
		await using instance = await fixture.introspectWorkflowInstance('Sleeper', 'result')
		await instance.modify(async (m) => m.disableSleeps())
		await call('/create?id=result')

		const result = await instance.waitForStepResult({ name: 'work' })
		expect(result).toEqual({ at: 'end' })
	})
})
