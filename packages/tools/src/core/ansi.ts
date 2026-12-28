import { styleText } from 'node:util'

export const ansi: Record<
	| 'blue'
	| 'bold'
	| 'cyan'
	| 'dim'
	| 'gray'
	| 'green'
	| 'grey'
	| 'magenta'
	| 'red'
	| 'whiteBright'
	| 'yellow',
	(s: string) => string
> = {
	blue: (s: string) => styleText('blue', s),
	bold: (s: string) => styleText('bold', s),
	cyan: (s: string) => styleText('cyan', s),
	dim: (s: string) => styleText('dim', s),
	gray: (s: string) => styleText('gray', s),
	green: (s: string) => styleText('green', s),
	grey: (s: string) => styleText('gray', s),
	magenta: (s: string) => styleText('magenta', s),
	red: (s: string) => styleText('red', s),
	whiteBright: (s: string) => styleText('whiteBright', s),
	yellow: (s: string) => styleText('yellow', s),
}
