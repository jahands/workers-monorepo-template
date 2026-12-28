import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'

import { execInherit } from '../core/exec'
import { resolveRepoRoot } from '../core/repo-paths'

const oxfmtFormatCmd = Command.make(
	'format',
	{
		path: Flag.String('path').pipe(Flag.withDescription('Path to format'), Flag.optional),
	},
	Effect.fnUntraced(function* ({ path: filePath }) {
		const pathService = yield* Path.Path
		const repoRoot = yield* resolveRepoRoot
		const fmtPath = Option.isSome(filePath) ? pathService.relative(repoRoot, filePath.value) : '.'

		yield* execInherit('oxfmt', ['--', fmtPath], {
			cwd: repoRoot,
		})
	})
).pipe(Command.withDescription('Format code with oxfmt'))

const oxfmtCheckCmd = Command.make(
	'check',
	{},
	Effect.fnUntraced(function* () {
		yield* execInherit('oxfmt', ['--check', '.'], {
			cwd: yield* resolveRepoRoot,
		})
	})
).pipe(Command.withDescription('Check code formatting with oxfmt'))

export const oxfmtCmd = Command.make('oxfmt').pipe(
	Command.withDescription('Format and check code with oxfmt'),
	Command.withSubcommands([oxfmtFormatCmd, oxfmtCheckCmd])
)
