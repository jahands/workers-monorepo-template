import { bindings, defineContainer, exports, triggers } from '@cloudflare/config/public'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { defineWorkerConfig, productionSecret } from './cf'

import type { ConfigContext } from '@cloudflare/config/public'

describe('defineWorkerConfig', () => {
	const config = defineWorkerConfig(() => ({
		name: 'test-worker',
		exports: {
			Sandbox: exports.durableObject({
				storage: 'sqlite',
				container: defineContainer({
					name: 'test-sandbox',
					schedulingPolicy: 'durable-object',
					images: { sandbox: { dockerfile: './Dockerfile' } },
				}),
			}),
		},
	}))

	afterEach(() => {
		vi.unstubAllEnvs()
	})

	it('keeps Durable Object-managed containers in production', () => {
		const production = config({ isPreview: false } as ConfigContext)

		expect(production.containers).toStrictEqual([
			{
				name: 'test-sandbox',
				schedulingPolicy: 'durable-object',
				images: { sandbox: { dockerfile: './Dockerfile' } },
			},
		])
	})

	it('drops Durable Object-managed containers from previews', () => {
		const preview = config({ isPreview: true } as ConfigContext)

		expect(preview.worker.exports).toStrictEqual({
			Sandbox: { type: 'durable-object', storage: 'sqlite' },
		})
		expect(preview.containers).toStrictEqual([])
	})

	it('sets ENVIRONMENT from context and process.env', () => {
		expect(config({ isPreview: true } as ConfigContext).worker.env.ENVIRONMENT).toStrictEqual({
			type: 'text',
			value: 'preview',
		})

		vi.stubEnv('ENVIRONMENT', 'production')
		expect(config({ isPreview: false } as ConfigContext).worker.env.ENVIRONMENT).toStrictEqual({
			type: 'text',
			value: 'production',
		})
	})

	it('binds WORKERS_METRICS analytics engine dataset by default', () => {
		expect(config({ isPreview: false } as ConfigContext).worker.env.WORKERS_METRICS).toStrictEqual({
			type: 'analytics-engine-dataset',
			name: 'WORKERS_METRICS',
		})
	})
})

describe('defineWorkerConfig production secrets', () => {
	const config = defineWorkerConfig(() => ({
		name: 'test-worker',
		env: { API_TOKEN: bindings.secret(), ORG_TOKEN: productionSecret() },
	}))

	it('binds production secrets in production', () => {
		const production = config({ isPreview: false } as ConfigContext)

		expect(production.worker.env.API_TOKEN).toStrictEqual({ type: 'secret' })
		expect(production.worker.env.ORG_TOKEN).toStrictEqual({ type: 'secret' })
	})

	it('drops production secrets from previews', () => {
		const preview = config({ isPreview: true } as ConfigContext)

		expect(preview.worker.env.API_TOKEN).toStrictEqual({ type: 'secret' })
		expect(preview.worker.env).not.toHaveProperty('ORG_TOKEN')
	})
})

describe('defineWorkerConfig compatibilityFlags', () => {
	it('enables global_fetch_strictly_public by default', () => {
		const routeConfig = defineWorkerConfig(() => ({
			name: 'route-worker',
			triggers: [triggers.fetch({ pattern: 'example.com/*', zone: 'example.com' })],
		}))

		expect(
			routeConfig({ isPreview: false } as ConfigContext).worker.compatibilityFlags
		).toStrictEqual(['nodejs_compat', 'global_fetch_strictly_public'])
		expect(
			routeConfig({ isPreview: true } as ConfigContext).worker.compatibilityFlags
		).toStrictEqual(['nodejs_compat', 'global_fetch_strictly_public'])
	})

	it('strips global_fetch_strictly_public when opting out with global_fetch_private_origin', () => {
		const optOutConfig = defineWorkerConfig(({ defaults }) => ({
			name: 'origin-proxy-worker',
			compatibilityFlags: [...defaults.compatibilityFlags, 'global_fetch_private_origin'],
		}))

		expect(
			optOutConfig({ isPreview: false } as ConfigContext).worker.compatibilityFlags
		).toStrictEqual(['nodejs_compat', 'global_fetch_private_origin'])
		expect(
			optOutConfig({ isPreview: true } as ConfigContext).worker.compatibilityFlags
		).toStrictEqual(['nodejs_compat', 'global_fetch_private_origin'])
	})

	it('deduplicates compatibilityFlags when a Worker repeats a default flag', () => {
		const config = defineWorkerConfig(({ defaults }) => ({
			name: 'explicit-public-worker',
			compatibilityFlags: [...defaults.compatibilityFlags, 'global_fetch_strictly_public'],
		}))

		expect(config({ isPreview: false } as ConfigContext).worker.compatibilityFlags).toStrictEqual([
			'nodejs_compat',
			'global_fetch_strictly_public',
		])
	})
})
