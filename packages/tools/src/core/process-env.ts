import * as Context from 'effect/Context'
import * as Layer from 'effect/Layer'

export class ProcessEnv extends Context.Service<
	ProcessEnv,
	Readonly<Record<string, string | undefined>>
>()('@repo/tools/core/process-env/ProcessEnv') {
	static readonly layer = Layer.sync(ProcessEnv, () => ({ ...process.env }))
}
