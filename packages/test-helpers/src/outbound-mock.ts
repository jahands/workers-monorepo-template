const PASSTHROUGH = Symbol('passthrough')
const NETWORK_ERROR = Symbol('network-error')

export type PathParams = Record<string, string>

export type HandlerResolver = (info: {
	request: Request
	params: PathParams
}) => Response | typeof PASSTHROUGH | Promise<Response | typeof PASSTHROUGH>

export interface OutboundHandler {
	method: string
	pattern: string | RegExp
	match: (url: URL) => PathParams | null
	resolver: HandlerResolver
	once?: boolean
	used?: boolean
}

export interface UnhandledRequestPrint {
	error: () => void
	warning: () => void
}

export interface ListenOptions {
	onUnhandledRequest?:
		| 'error'
		| 'warn'
		| 'bypass'
		| ((request: Request, print: UnhandledRequestPrint) => void)
	bypassLoopback?: boolean
}

export interface OutboundMockServer {
	handle: (request: Request, fallbackFetch?: typeof globalThis.fetch) => Promise<Response>
	use: (...handlers: OutboundHandler[]) => void
	resetHandlers: (...nextBase: OutboundHandler[]) => void
	listen: (options?: ListenOptions) => void
	configure: (options?: ListenOptions) => void
	close: () => void
}

export function passthrough(): typeof PASSTHROUGH {
	return PASSTHROUGH
}

export class HttpResponse extends Response {
	static text(body: string | null = '', init?: ResponseInit): HttpResponse {
		const headers = new Headers(init?.headers)
		if (!headers.has('content-type')) {
			headers.set('content-type', 'text/plain; charset=utf-8')
		}
		return new HttpResponse(body, { ...init, headers })
	}

	static html(body: string | null = '', init?: ResponseInit): HttpResponse {
		const headers = new Headers(init?.headers)
		if (!headers.has('content-type')) {
			headers.set('content-type', 'text/html; charset=utf-8')
		}
		return new HttpResponse(body, { ...init, headers })
	}

	static xml(body: string | null = '', init?: ResponseInit): HttpResponse {
		const headers = new Headers(init?.headers)
		if (!headers.has('content-type')) {
			headers.set('content-type', 'text/xml; charset=utf-8')
		}
		return new HttpResponse(body, { ...init, headers })
	}

	static override json(data: unknown, init?: ResponseInit): HttpResponse {
		const headers = new Headers(init?.headers)
		if (!headers.has('content-type')) {
			headers.set('content-type', 'application/json')
		}
		return new HttpResponse(JSON.stringify(data), { ...init, headers })
	}

	static arrayBuffer(body: ArrayBuffer, init?: ResponseInit): HttpResponse {
		const headers = new Headers(init?.headers)
		if (!headers.has('content-type')) {
			headers.set('content-type', 'application/octet-stream')
		}
		return new HttpResponse(body, { ...init, headers })
	}

	static override error(): Response {
		const res = Response.error()
		;(res as unknown as Record<symbol, boolean>)[NETWORK_ERROR] = true
		return res
	}
}

function escapeRegex(value: string): string {
	return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

function stripTrailingSlash(value: string): string {
	return value.endsWith('/') && value.length > 1 ? value.slice(0, -1) : value
}

function isLoopbackHost(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

function compileMatcher(pattern: string | RegExp): (url: URL) => PathParams | null {
	if (pattern instanceof RegExp) {
		return (url) => (pattern.test(url.href) ? {} : null)
	}

	const schemeEnd = pattern.indexOf('://')
	const isRelative = schemeEnd === -1 && pattern.startsWith('/')
	const pathStart = schemeEnd !== -1 ? pattern.indexOf('/', schemeEnd + 3) : 0
	const pathPart = pathStart !== -1 ? pattern.slice(pathStart) : ''

	if (!pathPart.includes(':') && !pattern.includes('*')) {
		const normalized = stripTrailingSlash(pattern)
		return (url) => {
			const target = isRelative ? url.pathname : url.origin + url.pathname
			return stripTrailingSlash(target) === normalized || url.href === pattern ? {} : null
		}
	}

	const paramNames: string[] = []
	const originPrefix = pathStart !== -1 ? pattern.slice(0, pathStart) : pattern
	const escapedOrigin = escapeRegex(originPrefix).replace(/\*/g, '.*')
	const escapedPath = escapeRegex(pathPart)
		.replace(/\/:([A-Za-z0-9_]+)/g, (_, name: string) => {
			paramNames.push(name)
			return '/([^/]+)'
		})
		.replace(/\*/g, '.*')
	const re = new RegExp(`^${escapedOrigin}${escapedPath}(?:\\?.*)?$`)

	return (url) => {
		const matched = isRelative
			? re.exec(url.pathname)
			: (re.exec(url.origin + url.pathname) ?? re.exec(url.href))
		if (!matched) {
			return null
		}
		const params: PathParams = {}
		for (let i = 0; i < paramNames.length; i++) {
			params[paramNames[i]!] = decodeURIComponent(matched[i + 1] ?? '')
		}
		return params
	}
}

type MethodHandlerFactory = (
	pattern: string | RegExp,
	resolver: HandlerResolver,
	options?: { once?: boolean }
) => OutboundHandler

export interface HttpMethods {
	all: MethodHandlerFactory
	get: MethodHandlerFactory
	post: MethodHandlerFactory
	put: MethodHandlerFactory
	delete: MethodHandlerFactory
	patch: MethodHandlerFactory
	head: MethodHandlerFactory
	options: MethodHandlerFactory
}

function createMethod(method: string): MethodHandlerFactory {
	return (pattern, resolver, options): OutboundHandler => ({
		method,
		pattern,
		match: compileMatcher(pattern),
		resolver,
		once: options?.once,
	})
}

export const http: HttpMethods = {
	all: createMethod('*'),
	get: createMethod('GET'),
	post: createMethod('POST'),
	put: createMethod('PUT'),
	delete: createMethod('DELETE'),
	patch: createMethod('PATCH'),
	head: createMethod('HEAD'),
	options: createMethod('OPTIONS'),
}

async function readUnreadBody(request: Request): Promise<void> {
	try {
		await request.clone().arrayBuffer()
	} catch {
		// Handler read the body, or the Worker aborted the request.
	}
}

export function setupOutboundMock(...initialHandlers: OutboundHandler[]): OutboundMockServer {
	const baseHandlers = [...initialHandlers]
	let runtimeHandlers: OutboundHandler[] = []
	let onUnhandled: ListenOptions['onUnhandledRequest'] = 'warn'
	let bypassLoopback = false
	let origFetch: typeof globalThis.fetch | null = null
	let active = false

	async function handle(
		request: Request,
		fallbackFetch?: typeof globalThis.fetch
	): Promise<Response> {
		const url = new URL(request.url)
		if (bypassLoopback && isLoopbackHost(url.hostname)) {
			return (fallbackFetch ?? origFetch ?? globalThis.fetch)(request)
		}

		const method = request.method.toUpperCase()

		for (const list of [runtimeHandlers, baseHandlers]) {
			for (const handler of list) {
				if (handler.used) {
					continue
				}
				if (handler.method !== '*' && handler.method !== method) {
					continue
				}
				const params = handler.match(url)
				if (!params) {
					continue
				}
				if (handler.once) {
					handler.used = true
				}

				const result = await handler.resolver({ request, params })
				if (result === PASSTHROUGH) {
					return (fallbackFetch ?? origFetch ?? globalThis.fetch)(request)
				}
				if ((result as unknown as Record<symbol, boolean>)[NETWORK_ERROR]) {
					throw new TypeError('Failed to fetch')
				}
				return result
			}
		}

		if (typeof onUnhandled === 'function') {
			onUnhandled(request, {
				error: () => console.error(`[outbound-mock] Unhandled ${method} ${request.url}`),
				warning: () => console.warn(`[outbound-mock] Unhandled ${method} ${request.url}`),
			})
			return new Response('Unhandled outbound request', { status: 500 })
		}

		if (onUnhandled === 'bypass') {
			return (fallbackFetch ?? origFetch ?? globalThis.fetch)(request)
		}

		if (onUnhandled === 'error') {
			console.error(`[outbound-mock] Unhandled ${method} ${request.url}`)
		} else {
			console.warn(`[outbound-mock] Unhandled ${method} ${request.url}`)
		}
		return new Response('Unhandled outbound request', { status: 500 })
	}

	return {
		handle,
		use(...handlers: OutboundHandler[]) {
			runtimeHandlers.unshift(...handlers)
		},
		resetHandlers(...nextBase: OutboundHandler[]) {
			runtimeHandlers = []
			for (const handler of baseHandlers) {
				handler.used = false
			}
			if (nextBase.length > 0) {
				baseHandlers.splice(0, baseHandlers.length, ...nextBase)
			}
		},
		listen(options?: ListenOptions) {
			if (options?.onUnhandledRequest) {
				onUnhandled = options.onUnhandledRequest
			}
			if (options?.bypassLoopback !== undefined) {
				bypassLoopback = options.bypassLoopback
			}
			if (!active) {
				active = true
				origFetch = globalThis.fetch
				const savedFetch = origFetch
				const patched = async (input: string | URL | Request, init?: RequestInit) => {
					let req: Request
					if (input instanceof Request) {
						req = init ? new Request(input, init) : input
					} else {
						req = new Request(input, init)
					}
					try {
						return await handle(req, savedFetch)
					} finally {
						await readUnreadBody(req)
					}
				}
				globalThis.fetch = Object.assign(patched, savedFetch) as typeof globalThis.fetch
			}
		},
		configure(options?: ListenOptions) {
			if (options?.onUnhandledRequest) {
				onUnhandled = options.onUnhandledRequest
			}
			if (options?.bypassLoopback !== undefined) {
				bypassLoopback = options.bypassLoopback
			}
		},
		close() {
			if (active && origFetch) {
				globalThis.fetch = origFetch
				origFetch = null
				active = false
			}
			runtimeHandlers = []
		},
	}
}
