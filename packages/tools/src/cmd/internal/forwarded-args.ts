import * as Argument from 'effect/cli/Argument'

// `pnpm <script> -- <args>` adds a second `--` when the script already ends with `--`.
export const forwardedArgs = (name: string, description: string) =>
	Argument.String(name).pipe(
		Argument.withDescription(description),
		Argument.variadic(),
		Argument.map((args) => (args[0] === '--' ? args.slice(1) : args))
	)
