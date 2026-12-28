import * as z from 'zod'

export type WorkersEnvironment = z.infer<typeof WorkersEnvironment>
export const WorkersEnvironment = z.enum(['VITEST', 'development', 'production', 'preview'])

export function isDeployedEnvironment(environment: WorkersEnvironment): boolean {
	return environment === 'production' || environment === 'preview'
}

export type SharedHonoEnv = {
	NAME: string
	ENVIRONMENT: WorkersEnvironment
	RELEASE: string
	CF_VERSION_METADATA?: WorkerVersionMetadata
}
export type SharedHonoVariables = {
	// Shared per-request variables across Workers
}

export interface HonoApp {
	Variables: SharedHonoVariables
	Bindings: SharedHonoEnv
}

export type SharedAppContext = {
	var: SharedHonoVariables
	env: SharedHonoEnv
	executionCtx: Pick<ExecutionContext, 'waitUntil'>
}
