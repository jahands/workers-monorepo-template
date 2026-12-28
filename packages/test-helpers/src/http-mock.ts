import { setupNetwork } from '@msw/cloudflare'
import { http, HttpResponse, passthrough } from 'msw'

const network = setupNetwork()

let isEnabled = false

type HttpHandler = Parameters<typeof network.use>[number]

function ensureHttpMocking(): void {
	if (isEnabled) {
		return
	}

	network.configure({ onUnhandledFrame: 'error' })
	network.enable()
	isEnabled = true
}

export function useHttpMock(...handlers: HttpHandler[]): void {
	ensureHttpMocking()
	network.use(...handlers)
}

export function resetHttpMocks(): void {
	if (!isEnabled) {
		return
	}

	network.resetHandlers()
}

export { HttpResponse, http, passthrough }
