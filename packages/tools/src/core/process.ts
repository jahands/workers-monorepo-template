import { ansi } from './ansi'

export function getOutcome({
	exitCode,
	skippedCode,
}: {
	exitCode: number | null
	skippedCode?: number
}) {
	if (exitCode === 0) {
		return ansi.green('Success!')
	} else if (exitCode === skippedCode) {
		return ansi.yellow('Skipped')
	} else {
		return ansi.red(`Failed with code: ${exitCode}`)
	}
}

export const SHFMT_SKIPPED_EXIT_CODE = 113
