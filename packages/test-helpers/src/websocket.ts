export function fetchWebSocket(fetcher: {
	fetch: (input: string, init: RequestInit) => Promise<Response>
}) {
	return class FetchWebSocket extends EventTarget {
		#ws: WebSocket | undefined
		#closeRequested: { code?: number; reason?: string } | undefined

		constructor(url: string) {
			super()
			void fetcher.fetch(url, { headers: { Upgrade: 'websocket' } }).then(
				(res) => this.#open(res),
				() => this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
			)
		}

		#open(res: Response): void {
			const ws = res.webSocket
			if (ws === null) {
				this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
				return
			}

			ws.accept()
			this.#ws = ws
			ws.addEventListener('message', (e) =>
				this.dispatchEvent(new MessageEvent('message', { data: e.data }))
			)
			ws.addEventListener('close', (e) =>
				this.dispatchEvent(new CloseEvent('close', { code: e.code, reason: e.reason }))
			)
			if (this.#closeRequested !== undefined) {
				ws.close(this.#closeRequested.code, this.#closeRequested.reason)
				return
			}

			this.dispatchEvent(new Event('open'))
		}

		send(message: string): void {
			this.#ws?.send(message)
		}

		close(code?: number, reason?: string): void {
			if (this.#ws === undefined) {
				this.#closeRequested = { code, reason }
				return
			}
			this.#ws.close(code, reason)
		}
	}
}
