import type { HonoApp, SharedHonoEnv, SharedHonoVariables } from '@repo/hono-helpers'

export type Env = SharedHonoEnv & {
	// add additional Bindings here
}

/** Variables can be extended */
export type Variables = SharedHonoVariables

export interface App extends HonoApp {
	Bindings: Env
	Variables: Variables
}
