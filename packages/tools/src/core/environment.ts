import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'

import { runSyncWithEnv } from './run-sync-env'

const TRUE_STRINGS = new Set(['true', '1', 'yes', 'on', 'y', 'enabled'])

const optionalString = (name: string) => Config.String(name).pipe(Config.withDefault(''))

export const isCI = optionalString('CI').pipe(
	Config.map((raw) => TRUE_STRINGS.has(raw.trim().toLowerCase())),
	Effect.orDie
)

export const isCISync = (): boolean => runSyncWithEnv(isCI)
