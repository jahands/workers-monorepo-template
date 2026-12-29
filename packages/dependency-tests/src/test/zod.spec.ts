import { describe, expect, it, test } from 'vitest'
import * as z from 'zod'

describe('zod v4 codecs', () => {
	test('stringToDate', () => {
		const stringToDate = z.codec(z.iso.datetime(), z.date(), {
			encode: (date) => date.toISOString(),
			decode: (isoString) => new Date(isoString),
		})

		const dateStr = '2025-01-01T00:00:00.000Z'

		const encoded = stringToDate.encode(new Date(dateStr))
		expect(encoded).toBe(dateStr)

		const decoded = stringToDate.decode(dateStr)
		expect(decoded).toBeInstanceOf(Date)
		expect(decoded.toISOString()).toBe(dateStr)
	})

	it('validates values before encoding and decoding', () => {
		const schema = z.string().refine((s) => s.includes('hello'), { error: 'must contain hello' })
		const codec = z.codec(schema, z.string(), {
			encode: (s) => s,
			decode: (s) => s,
		})

		expect(() => codec.decode('world')).toThrow(/must contain hello/)
		expect(codec.decode('hello world')).toBe('hello world')
	})
})
