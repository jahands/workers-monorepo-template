import { bindings } from '@cloudflare/config/public'
import * as z from 'zod'

import type {
	CloudflareConfig,
	ConfigContext,
	SecretBinding,
	WorkerConfig,
} from '@cloudflare/config/public'

export const defaultCompatibilityDate = '2026-06-04'
export const defaultCompatibilityFlags = ['nodejs_compat', 'global_fetch_strictly_public'] as const

function defaultEnv(ctx: ConfigContext, name: string) {
	return {
		NAME: bindings.text(name),
		ENVIRONMENT: bindings.text(
			ctx.isPreview
				? 'preview'
				: z.enum(['development', 'production']).parse(process.env.ENVIRONMENT ?? 'development')
		),
		RELEASE: bindings.text(process.env.RELEASE ?? 'unknown'),
		CF_VERSION_METADATA: bindings.versionMetadata(),
		WORKERS_METRICS: bindings.analyticsEngineDataset({ name: 'WORKERS_METRICS' }),
	} satisfies WorkerConfig['env']
}

const productionSecrets = new WeakSet<SecretBinding>()

export function productionSecret(): SecretBinding {
	const binding = bindings.secret()
	productionSecrets.add(binding)
	return binding
}

export function defineWorkerConfig<const TWorker extends WorkerInput>(
	defineWorker: (c: { defaults: WorkerDefaults }) => TWorker
) {
	const defaults: WorkerDefaults = {
		compatibilityDate: defaultCompatibilityDate,
		compatibilityFlags: [...defaultCompatibilityFlags],
		workersDev: false,
		previewUrls: true,
		observability: {
			logs: {
				enabled: true,
				headSamplingRate: 1,
			},
			traces: {
				enabled: true,
				headSamplingRate: 1,
			},
		},
	}

	const worker = defineWorker({ defaults })
	const { accountId, domains, triggers, ...rest } = worker
	const uniqueFlags = [...new Set(rest.compatibilityFlags ?? defaults.compatibilityFlags)]
	// Cloudflare rejects conflicting enable/disable flags in the same list.
	const compatibilityFlags = uniqueFlags.includes('global_fetch_private_origin')
		? uniqueFlags.filter((flag) => flag !== 'global_fetch_strictly_public')
		: uniqueFlags

	return (ctx: ConfigContext) => {
		const env = {
			...defaultEnv(ctx, worker.name),
			...worker.env,
		} as DefaultEnv & TWorker['env']

		const config = {
			...(accountId !== undefined ? { accountId } : {}),
			worker: {
				...defaults,
				...rest,
				compatibilityFlags,
				// Without the assertion, `satisfies` widens InferEnv's binding names to `string`.
				env: env as typeof env,
				...(ctx.isPreview
					? { exports: previewExports(worker.exports), env: previewEnv(env, worker.name) }
					: { domains, triggers }),
			} satisfies WorkerConfig,
		} satisfies CloudflareConfig
		const exports: WorkerConfig['exports'] = config.worker.exports

		return {
			...config,
			containers: Object.values(exports ?? {}).flatMap((value) =>
				value.type === 'durable-object' && 'container' in value && value.container !== undefined
					? [value.container]
					: []
			),
		} satisfies CloudflareConfig
	}
}

type WorkerInput = Omit<WorkerConfig, 'compatibilityDate'> & {
	compatibilityDate?: string
	accountId?: string
}

type WorkerDefaults = Required<
	Pick<
		WorkerConfig,
		'compatibilityDate' | 'compatibilityFlags' | 'workersDev' | 'previewUrls' | 'observability'
	>
>

type DefaultEnv = ReturnType<typeof defaultEnv>

function previewWorkflowName(name: string) {
	return `${name}_previews`
}

function previewExports<TExports extends WorkerConfig['exports']>(exports: TExports): TExports {
	if (exports === undefined) {
		return exports
	}

	return Object.fromEntries(
		Object.entries(exports).map(([exportName, value]) => {
			// Previews create new namespaces, which Cloudflare only provisions with SQLite storage.
			if (value.type === 'durable-object' && 'storage' in value && value.storage === 'legacy-kv') {
				return [exportName, { ...value, storage: 'sqlite' }]
			}

			if (value.type === 'durable-object' && 'container' in value && value.container) {
				const container = value.container
				// cf previews deploy rejects Durable Object-managed containers.
				if ('schedulingPolicy' in container && container.schedulingPolicy === 'durable-object') {
					const { container: _container, ...durableObject } = value
					return [exportName, durableObject]
				}

				return [
					exportName,
					{
						...value,
						container:
							'maxInstances' in container
								? { ...container, maxInstances: Math.min(container.maxInstances ?? 2, 2) }
								: container,
					},
				]
			}

			if (value.type !== 'workflow') {
				return [exportName, value]
			}

			const { schedules: _schedules, ...workflow } = value
			return [exportName, { ...workflow, name: previewWorkflowName(value.name) }]
		})
	) as TExports
}

function previewEnv<TEnv extends NonNullable<WorkerConfig['env']>>(env: TEnv, name: string): TEnv {
	return Object.fromEntries(
		Object.entries(env)
			.filter(([, value]) => !(value && value.type === 'secret' && productionSecrets.has(value)))
			.map(([binding, value]) => {
				if (value && value.type === 'workflow' && value.worker === name) {
					return [binding, { ...value, name: previewWorkflowName(value.name) }]
				}

				return [binding, value]
			})
	) as TEnv
}
