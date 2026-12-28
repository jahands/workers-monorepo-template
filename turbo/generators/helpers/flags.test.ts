import { describe, expect, it } from 'vitest'

import { answersFromFlags, generatorArgs, parseFlags } from './flags'

import type { PlopTypes } from '@turbo/gen'

const prompts: PlopTypes.PromptQuestion[] = [
	{ type: 'list', name: 'appsDir', message: 'Workspace location?', choices: ['apps', 'apps2'] },
	{
		type: 'input',
		name: 'name',
		message: 'name of worker',
		validate: (s: string) => (s.startsWith('x') ? 'no x names' : true),
	},
	{ type: 'confirm', name: 'usedInWorkers', message: 'Used in Workers?', default: true },
]

describe('generatorArgs', () => {
	it('reads args from bun gen --args', () => {
		expect(
			generatorArgs(['node', 'cli.js', 'run', 'x', '--args', 'a=1', 'b=2 3', '--root', '.'])
		).toEqual(['a=1', 'b=2 3'])
		expect(generatorArgs(['node', 'cli.js', 'run', 'x', '-a', 'a=1'])).toEqual(['a=1'])
	})

	it('returns no args without --args', () => {
		expect(generatorArgs(['node', 'cli.js'])).toEqual([])
	})
})

describe('parseFlags', () => {
	it('splits key=value pairs on the first equals sign', () => {
		expect(parseFlags(['name=foo', 'schedule=*/5 * * * *', 'q=a=b'])).toEqual(
			new Map([
				['name', 'foo'],
				['schedule', '*/5 * * * *'],
				['q', 'a=b'],
			])
		)
	})

	it('rejects arguments that are not key=value', () => {
		expect(() => parseFlags(['foo'])).toThrow('expected key=value')
		expect(() => parseFlags(['=foo'])).toThrow('expected key=value')
	})
})

describe('answersFromFlags', () => {
	it('answers every prompt from kebab-case flags', async () => {
		await expect(
			answersFromFlags('new-worker', prompts, ['name=foo', 'apps-dir=apps2', 'used-in-workers=no'])
		).resolves.toEqual({ appsDir: 'apps2', name: 'foo', usedInWorkers: false })
	})

	it('falls back to the prompt default', async () => {
		await expect(
			answersFromFlags('new-worker', prompts, ['name=foo', 'apps-dir=apps'])
		).resolves.toEqual({ appsDir: 'apps', name: 'foo', usedInWorkers: true })
	})

	it('runs the prompt validator', async () => {
		await expect(
			answersFromFlags('new-worker', prompts, ['name=xfoo', 'apps-dir=apps'])
		).rejects.toThrow('Invalid "name": no x names')
	})

	it('rejects values outside the list choices', async () => {
		await expect(
			answersFromFlags('new-worker', prompts, ['name=foo', 'apps-dir=demos'])
		).rejects.toThrow('Invalid "apps-dir": expected one of apps, apps2, got "demos"')
	})

	it('fails with usage when a prompt without a default is missing', async () => {
		await expect(answersFromFlags('new-worker', prompts, ['name=foo'])).rejects.toThrow(
			'Missing flag "apps-dir". Usage:\n  bun gen new-worker --args apps-dir=<apps|apps2> name=<value> [used-in-workers=<true|false>]'
		)
	})

	it('fails with usage on unknown flags', async () => {
		await expect(answersFromFlags('new-worker', prompts, ['appsDir=apps'])).rejects.toThrow(
			'Unknown flag "appsDir"'
		)
	})
})
