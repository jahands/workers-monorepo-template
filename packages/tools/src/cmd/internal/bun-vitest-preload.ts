import * as assert from 'node:assert/strict'
import { plugin } from 'bun'
import * as bt from 'bun:test'

bt.setDefaultTimeout(60_000)

function isAsymmetricMatcher(value: unknown): boolean {
	if (typeof value !== 'object' || value === null) {
		return false
	}
	if (typeof (value as { asymmetricMatch?: unknown }).asymmetricMatch === 'function') {
		return true
	}
	const tag = (value as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag]
	return typeof tag === 'string' && tag.startsWith('Expect')
}

function prototypesMatch(
	actual: unknown,
	expected: unknown,
	seen = new WeakSet<object>()
): boolean {
	if (isAsymmetricMatcher(expected)) {
		return true
	}
	if (
		typeof actual !== 'object' ||
		actual === null ||
		typeof expected !== 'object' ||
		expected === null
	) {
		return true
	}
	if (Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) {
		return false
	}
	if (seen.has(actual)) {
		return true
	}
	seen.add(actual)

	if (Array.isArray(actual) && Array.isArray(expected)) {
		if (actual.length !== expected.length) {
			return false
		}
		for (let i = 0; i < actual.length; i++) {
			if (!prototypesMatch(actual[i], expected[i], seen)) {
				return false
			}
		}
		return true
	}

	if (
		actual instanceof Date ||
		actual instanceof RegExp ||
		actual instanceof Map ||
		actual instanceof Set
	) {
		return true
	}

	for (const key of Object.keys(expected)) {
		if (key in actual) {
			if (
				!prototypesMatch(
					(actual as Record<string, unknown>)[key],
					(expected as Record<string, unknown>)[key],
					seen
				)
			) {
				return false
			}
		}
	}
	return true
}

const expectProto = Object.getPrototypeOf(bt.expect(1)) as {
	toStrictEqual: (expected: unknown) => void
}
const nativeToStrictEqual = expectProto.toStrictEqual

bt.expect.extend({
	toStrictEqual(received: unknown, expected: unknown) {
		try {
			nativeToStrictEqual.call(bt.expect(received), expected)
		} catch (err) {
			return {
				pass: false,
				message: () => (err instanceof Error ? err.message : String(err)),
			}
		}
		if (!prototypesMatch(received, expected)) {
			return {
				pass: false,
				message: () => 'Expected values to have strictly equal prototypes',
			}
		}
		return {
			pass: true,
			message: () => `Expected values not to strictly equal ${this.utils.printExpected(expected)}`,
		}
	},
})

plugin({
	name: 'vitest-compat',
	setup(build) {
		build.module('vitest', () => ({
			exports: {
				...bt,
				assert,
			},
			loader: 'object',
		}))
	},
})
