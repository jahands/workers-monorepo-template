import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'

// The default ConfigProvider caches env vars on first lookup; provide a fresh one per call.
export const runSyncWithEnv = <A, E>(
	effect: Effect.Effect<A, E>,
	options?: { readonly preserveEmptyStrings?: boolean }
): A =>
	Effect.runSync(
		Effect.provideService(effect, ConfigProvider.ConfigProvider, ConfigProvider.fromEnv(options))
	)
