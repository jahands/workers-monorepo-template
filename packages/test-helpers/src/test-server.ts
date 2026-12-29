// This file can only be used within Node tests

import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBuildOutput } from '@cloudflare/build-output-utils'
import { createTestServer } from '@cloudflare/test-server'
import { afterAll, afterEach, beforeAll } from 'vitest'

import { http, HttpResponse, passthrough, setupOutboundMock } from './outbound-mock'

import type { TestServer, TestServerOptions } from '@cloudflare/test-server'
import type { OutboundHandler, OutboundMockServer } from './outbound-mock'

export { HttpResponse, http, passthrough }
export type { OutboundHandler, OutboundMockServer }

type WorkerInput = TestServerOptions['workers'][number]
type ProjectWorkerInput = Extract<WorkerInput, { projectDir: unknown }>
type WorkerBinding = NonNullable<ProjectWorkerInput['envOverrides']>[string]

function resolveProjectDir(root: string, projectDir: string | URL): string {
	return path.resolve(root, projectDir instanceof URL ? fileURLToPath(projectDir.href) : projectDir)
}

export function setupWorkerTestServer(
	options: TestServerOptions,
	mockOptions: { outboundHandlers?: OutboundHandler[] } = {}
): {
	server: TestServer
	network: OutboundMockServer
} {
	const server = createTestServer()
	const network = setupOutboundMock(...(mockOptions.outboundHandlers ?? []))
	const unhandledRequests: string[] = []
	const unhandledInExpectedFailures: string[] = []

	beforeAll(async () => {
		const onUnhandledRequest = (
			request: Request,
			print: { error: () => void; warning: () => void }
		) => {
			unhandledRequests.push(`${request.method} ${request.url}`)
			print.error()
		}

		network.listen({ onUnhandledRequest, bypassLoopback: true })

		const defaults = await withRepoDefaults(options)
		await server.update(defaults)
		await server.listen()
	})

	// Rest parameter keeps fn.length === 0 so bun:test does not treat ctx as a Jest done() callback.
	afterEach(
		async (
			...args: [{ task?: { name: string; fails?: boolean; result?: { state?: string } } }?]
		) => {
			const task = args[0]?.task
			if (task?.result?.state === 'fail' && !task.fails) {
				server.debug()
			}

			await server.reset()
			network.resetHandlers()

			const unhandled = unhandledRequests.splice(0)
			if (unhandled.length === 0) {
				return
			}
			// Vitest inverts a test.fails result after afterEach, which would turn this error into a pass.
			if (task?.fails) {
				unhandledInExpectedFailures.push(`${task.name}: ${unhandled.join(', ')}`)
				return
			}
			throw new Error(`Outbound requests with no mock handler: ${unhandled.join(', ')}`)
		}
	)

	afterAll(async () => {
		network.close()
		await server.close()
		if (unhandledInExpectedFailures.length > 0) {
			throw new Error(
				`Outbound requests with no mock handler in test.fails tests: ${unhandledInExpectedFailures.join('; ')}`
			)
		}
	})

	return {
		server: process.versions.bun ? wrapServerForBun(server) : server,
		network,
	}
}

// Bun's built-in undici.fetch ignores Miniflare's DispatchFetchDispatcher, so rewrite
// absolute non-local URLs to the local listener with MF-Original-URL before dispatch.
function wrapFetchForBun(server: TestServer, origFetch: TestServer['fetch']): TestServer['fetch'] {
	return (async (input: string | URL | Request, init?: RequestInit) => {
		let rawUrl: string
		if (typeof input === 'string') {
			rawUrl = input
		} else if (input instanceof URL) {
			rawUrl = input.href
		} else {
			rawUrl = input.url
		}
		if (!URL.canParse(rawUrl)) {
			return origFetch(input as never, init as never)
		}

		const originalUrl = new URL(rawUrl)
		const { url: baseUrl } = await server.listen()
		if (originalUrl.origin === baseUrl.origin) {
			return origFetch(input as never, init as never)
		}

		const rewrittenUrl = new URL(originalUrl.pathname + originalUrl.search, baseUrl)
		const headers = new Headers(input instanceof Request ? input.headers : undefined)
		if (init?.headers) {
			new Headers(init.headers).forEach((value, key) => headers.set(key, value))
		}
		if (!headers.has('MF-Original-URL')) {
			headers.set('MF-Original-URL', originalUrl.href)
		}
		if (!headers.has('MF-Disable-Pretty-Error')) {
			headers.set('MF-Disable-Pretty-Error', 'true')
		}

		if (input instanceof Request) {
			const cloned = new Request(rewrittenUrl, {
				method: input.method,
				headers,
				body: input.body,
				...init,
			})
			return origFetch(cloned as never)
		}
		return origFetch(rewrittenUrl.href as never, { ...init, headers } as never)
	}) as TestServer['fetch']
}

function wrapServerForBun(server: TestServer): TestServer {
	const wrappedFetch = wrapFetchForBun(server, server.fetch.bind(server))
	return new Proxy(server, {
		get(target, prop, receiver) {
			if (prop === 'fetch') {
				return wrappedFetch
			}
			if (prop === 'getWorker') {
				return (name?: string) => {
					const worker = target.getWorker(name)
					const wrappedWorkerFetch = wrapFetchForBun(target, worker.fetch.bind(worker))
					return new Proxy(worker, {
						get(wTarget, wProp, wReceiver) {
							if (wProp === 'fetch') {
								return wrappedWorkerFetch
							}
							const wVal = Reflect.get(wTarget, wProp, wReceiver)
							return typeof wVal === 'function' ? wVal.bind(wTarget) : wVal
						},
					})
				}
			}
			const val = Reflect.get(target, prop, receiver)
			return typeof val === 'function' ? val.bind(target) : val
		},
	})
}

async function withRepoDefaults(options: TestServerOptions): Promise<TestServerOptions> {
	const root = options.root ?? process.cwd()
	const workers = await Promise.all(
		options.workers.map(async (input): Promise<WorkerInput> => {
			if (!('projectDir' in input)) {
				return input
			}

			const projectDir = resolveProjectDir(root, input.projectDir)
			const declared = await getDeclaredBindings(projectDir, input)
			const defaults: Record<string, WorkerBinding> = {}
			if (declared.has('ENVIRONMENT')) {
				defaults.ENVIRONMENT = { type: 'text', value: 'VITEST' }
			}

			return {
				...input,
				envOverrides: { ...defaults, ...input.envOverrides },
			}
		})
	)

	return { ...options, workers }
}

async function getDeclaredBindings(
	projectDir: string,
	input: ProjectWorkerInput
): Promise<Set<string>> {
	const buildOutput = await readBuildOutput(projectDir)
	const worker =
		input.name === undefined
			? buildOutput.workers.default
			: Object.values(buildOutput.workers).find(({ config }) => config.name === input.name)
	return new Set(Object.keys(worker?.config.env ?? {}))
}
