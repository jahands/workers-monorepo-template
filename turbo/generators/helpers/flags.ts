import { match, P } from 'ts-pattern'

import type { PlopTypes } from '@turbo/gen'

// plop's own --args handling is positional and rejects `when` prompts, so read
// the `bun gen <name> --args a=1 b=2` flags ourselves
export function generatorArgs(argv = process.argv): string[] {
	const flag = argv.findIndex((a) => a === '--args' || a === '-a')
	if (flag === -1) {
		return []
	}

	const args: string[] = []
	for (const a of argv.slice(flag + 1)) {
		if (a.startsWith('-')) {
			break
		}

		args.push(a)
	}

	return args
}

export function parseFlags(args: string[]): Map<string, string> {
	const flags = new Map<string, string>()
	for (const arg of args) {
		const i = arg.indexOf('=')
		if (i < 1) {
			throw new Error(`Invalid argument "${arg}" - expected key=value (e.g. name=my-worker)`)
		}

		flags.set(arg.slice(0, i), arg.slice(i + 1))
	}

	return flags
}

function flagName(p: PlopTypes.PromptQuestion): string {
	if (p.name === undefined) {
		throw new Error('every prompt must have a name')
	}
	return p.name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

export function flagUsage(generatorName: string, prompts: PlopTypes.PromptQuestion[]): string {
	const flags = prompts.map((p) => {
		const value = match(p)
			.with({ choices: P.array() }, ({ choices }) => `<${choices.join('|')}>`)
			.with({ type: 'confirm' }, () => '<true|false>')
			.otherwise(() => '<value>')
		const flag = `${flagName(p)}=${value}`
		return p.default === undefined ? flag : `[${flag}]`
	})
	return `bun gen ${generatorName} --args ${flags.join(' ')}`
}

export async function answersFromFlags(
	generatorName: string,
	prompts: PlopTypes.PromptQuestion[],
	args: string[]
): Promise<PlopTypes.Answers> {
	const flags = parseFlags(args)
	const usage = flagUsage(generatorName, prompts)

	const known = new Set(prompts.map(flagName))
	for (const key of flags.keys()) {
		if (!known.has(key)) {
			throw new Error(`Unknown flag "${key}". Usage:\n  ${usage}`)
		}
	}

	const answers: PlopTypes.Answers = {}
	for (const p of prompts) {
		const name = flagName(p)
		const raw = flags.get(name)
		if (raw === undefined && p.default === undefined) {
			throw new Error(`Missing flag "${name}". Usage:\n  ${usage}`)
		}

		const value = raw === undefined ? p.default : coerce(p, name, raw)
		const valid = p.validate === undefined ? true : await p.validate(value, answers)
		if (valid !== true) {
			throw new Error(`Invalid "${name}": ${valid === false ? 'invalid value' : valid}`)
		}

		answers[p.name as string] = value
	}

	return answers
}

function coerce(p: PlopTypes.PromptQuestion, name: string, raw: string): string | boolean {
	return match(p)
		.with({ choices: P.array() }, ({ choices }) => {
			if (!choices.includes(raw)) {
				throw new Error(`Invalid "${name}": expected one of ${choices.join(', ')}, got "${raw}"`)
			}
			return raw
		})
		.with({ type: 'confirm' }, () =>
			match(raw.toLowerCase())
				.with('yes', 'y', 'true', 't', () => true)
				.with('no', 'n', 'false', 'f', () => false)
				.otherwise(() => {
					throw new Error(`Invalid "${name}": expected true or false, got "${raw}"`)
				})
		)
		.otherwise(() => raw)
}

type Inquirer = { prompt: (prompts: PlopTypes.PromptQuestion[]) => Promise<PlopTypes.Answers> }

export const generators: Array<{ name: string; description: string; usage: string }> = []

export function setGenerator(
	plop: PlopTypes.NodePlopAPI,
	name: string,
	config: PlopTypes.PlopGeneratorConfig & { prompts: PlopTypes.PromptQuestion[] }
): PlopTypes.PlopGenerator {
	generators.push({
		name,
		description: config.description ?? '',
		usage: flagUsage(name, config.prompts),
	})
	return plop.setGenerator(name, {
		...config,
		prompts: async (inquirer: unknown) => {
			const args = generatorArgs()
			if (args.length === 0) {
				return (inquirer as Inquirer).prompt(config.prompts)
			}
			return answersFromFlags(name, config.prompts, args)
		},
	})
}
