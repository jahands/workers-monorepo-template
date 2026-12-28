import { describe, expect, test } from 'vitest'

import { isWorkers } from '@repo/test-helpers'

function streamOf(...chunks: string[]) {
	const encoder = new TextEncoder()
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
			controller.close()
		},
	})
	return new Response(body, { headers: { 'content-type': 'text/html' } })
}

async function titleTexts(res: Response): Promise<string[]> {
	const texts: string[] = []
	await new HTMLRewriter()
		.on('title', {
			text(text) {
				texts.push(text.text)
			},
		})
		.transform(res)
		.arrayBuffer()
	return texts
}

describe.runIf(isWorkers())('HTMLRewriter', () => {
	test('text handlers get the text, then an empty chunk that ends it', async () => {
		const res = streamOf('<html><head><title>A | b</title></head><body>no</body></html>')
		expect(await titleTexts(res)).toStrictEqual(['A | b', ''])
	})

	test('text arriving in chunks calls the handler once per chunk', async () => {
		const res = streamOf('<title>Hello ', 'Workers</title>')
		expect(await titleTexts(res)).toStrictEqual(['Hello ', 'Workers', ''])
	})

	test('text and attributes keep their HTML entities', async () => {
		expect(await titleTexts(streamOf('<title>Q&amp;A</title>'))).toStrictEqual(['Q&amp;A', ''])

		let content: string | null = null
		await new HTMLRewriter()
			.on('meta[name="description"]', {
				element(el) {
					content = el.getAttribute('content')
				},
			})
			.transform(streamOf('<meta name="description" content="Q&amp;A">'))
			.arrayBuffer()
		expect(content).toBe('Q&amp;A')
	})
})
