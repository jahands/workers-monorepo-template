import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'

import { ansi } from './ansi'
import { CliUserError } from './cli-error'

export const ensureDevVarsExists = Effect.fnUntraced(function* () {
	const fs = yield* FileSystem.FileSystem
	const [devVarsExists, exampleDevVarsExists] = yield* Effect.all(
		[
			fs.exists('.dev.vars').pipe(Effect.orElseSucceed(() => false)),
			fs.exists('.dev.vars.example').pipe(Effect.orElseSucceed(() => false)),
		],
		{ concurrency: 2 }
	)

	if (!devVarsExists && exampleDevVarsExists) {
		yield* Console.log(ansi.grey('Copying .dev.vars.example to .dev.vars'))
		yield* fs
			.copy('.dev.vars.example', '.dev.vars')
			.pipe(Effect.mapError((cause) => new CliUserError({ message: cause.message })))
	}
})
