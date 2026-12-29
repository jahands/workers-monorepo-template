import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { execInherit } from '../core/exec'

const ciCheckCmd = Command.make(
	'check',
	{},
	Effect.fnUntraced(function* () {
		yield* execInherit('bun', ['turbo', 'check:ci'], {
			verbose: true,
			env: { FORCE_COLOR: '1' },
		})
	})
).pipe(Command.withDescription('Run CI checks'))

export const ciCmd = Command.make('ci').pipe(
	Command.withDescription('Scripts used in CI'),
	Command.withSubcommands([ciCheckCmd])
)
