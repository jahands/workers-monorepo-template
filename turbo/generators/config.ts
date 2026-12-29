import path from 'node:path'

import {
	NewPackageAnswers,
	NewTanstackWorkerAnswers,
	NewWorkerAnswers,
	NewWorkflowsAnswers,
} from './answers'
import { generators, setGenerator } from './helpers/flags'
import { packageDestination } from './helpers/package-destination'
import { partials } from './helpers/partials'
import {
	pascalText,
	pascalTextPlural,
	pascalTextSingular,
	slugifyText,
	slugifyTextPlural,
	slugifyTextSingular,
} from './helpers/slugify'
import { nameValidator } from './helpers/validate'
import { workspaceDirValidator } from './helpers/workspace-dir'
import { fixDepsAndFormat } from './plugins/fix-deps-and-format'
import { pnpmFix } from './plugins/pnpm-fix'
import { pnpmInstall } from './plugins/pnpm-install'

import type { PlopTypes } from '@turbo/gen'

interface TanstackGenerator {
	name: string
	description: string
	honoDependencyPartial: string
	templates: string[]
}

export default function generator(plop: PlopTypes.NodePlopAPI): void {
	plop.setActionType('pnpmInstall', pnpmInstall as PlopTypes.CustomActionFunction)
	plop.setActionType('pnpmFix', pnpmFix as PlopTypes.CustomActionFunction)
	plop.setActionType('fixDepsAndFormat', fixDepsAndFormat as PlopTypes.CustomActionFunction)

	plop.setHelper('slug', slugifyText)
	plop.setHelper('slug-s', slugifyTextSingular)
	plop.setHelper('slug-p', slugifyTextPlural)

	plop.setHelper('pascal', pascalText)
	plop.setHelper('pascal-s', pascalTextSingular)
	plop.setHelper('pascal-p', pascalTextPlural)

	// Packages are created in the directory the generator was run from, so only
	// ask which workspace directory to use when running from the workspace root.
	const inWorkspaceRoot = path.resolve(process.cwd()) === path.resolve(plop.getDestBasePath())
	function dirPrompt(defaultDir: string): PlopTypes.PromptQuestion[] {
		return inWorkspaceRoot
			? [
					{
						type: 'input',
						name: 'dir',
						message: 'Workspace directory (relative to root, e.g. apps, packages)?',
						default: defaultDir,
						validate: (input: string) => workspaceDirValidator(plop.getDestBasePath(), input),
					},
				]
			: []
	}

	setGenerator(plop, 'new-worker', {
		description: 'Create a new Hono fetch Cloudflare Worker in <dir>/<name>/',
		prompts: [
			...dirPrompt('apps'),
			{
				type: 'input',
				name: 'name',
				message: 'name of worker',
				validate: nameValidator,
			},
		],
		actions: (data: unknown) => {
			const answers = NewWorkerAnswers.parse(data)
			process.chdir(answers.turbo.paths.root)
			const destination = packageDestination(
				answers.turbo.paths,
				slugifyText(answers.name),
				answers.dir ?? 'apps'
			)

			const actions: PlopTypes.Actions = [
				{
					type: 'addMany',
					base: 'templates/fetch-worker',
					destination,
					templateFiles: ['templates/fetch-worker/**/**.hbs'],
					data: answers,
					skipIfExists: true,
				},
				{ type: 'pnpmInstall' },
				{ type: 'pnpmFix' },
				{ type: 'pnpmInstall' },
			]

			return actions
		},
	})

	setGenerator(plop, 'new-worker-minimal', {
		description: 'Create a new minimal fetch Cloudflare Worker in <dir>/<name>/',
		prompts: [
			...dirPrompt('apps'),
			{
				type: 'input',
				name: 'name',
				message: 'name of worker',
				validate: nameValidator,
			},
		],
		actions: (data: unknown) => {
			const answers = NewWorkerAnswers.parse(data)
			process.chdir(answers.turbo.paths.root)
			const destination = packageDestination(
				answers.turbo.paths,
				slugifyText(answers.name),
				answers.dir ?? 'apps'
			)

			const actions: PlopTypes.Actions = [
				{
					type: 'addMany',
					base: 'templates/fetch-worker-minimal',
					destination,
					templateFiles: ['templates/fetch-worker-minimal/**/**.hbs'],
					data: answers,
					skipIfExists: true,
				},
				{ type: 'pnpmInstall' },
				{ type: 'pnpmFix' },
				{ type: 'pnpmInstall' },
			]

			return actions
		},
	})

	const tanstackGenerators = [
		{
			name: 'tanstack-worker',
			description: 'Create a new TanStack Start Cloudflare Worker in <dir>/<name>/',
			honoDependencyPartial: '',
			templates: ['templates/tanstack-worker'],
		},
		{
			name: 'tanstack-hono-worker',
			description:
				'Create a new TanStack Start Cloudflare Worker served through a Hono app in <dir>/<name>/',
			honoDependencyPartial: partials.honoDependency,
			// Hono overrides are added first so shared tanstack-worker files skip them.
			templates: ['templates/tanstack-hono-worker', 'templates/tanstack-worker'],
		},
	] satisfies TanstackGenerator[]

	for (const gen of tanstackGenerators) {
		setGenerator(plop, gen.name, {
			description: gen.description,
			prompts: [
				...dirPrompt('apps'),
				{
					type: 'input',
					name: 'name',
					message: 'name of worker',
					validate: nameValidator,
				},
			],
			actions: (data: unknown) => {
				const answers = NewTanstackWorkerAnswers.parse(data)
				process.chdir(answers.turbo.paths.root)
				plop.setPartial('honoDependencyPartial', gen.honoDependencyPartial)
				const destination = packageDestination(
					answers.turbo.paths,
					slugifyText(answers.name),
					answers.dir ?? 'apps'
				)

				const actions: PlopTypes.Actions = [
					...gen.templates.map((base): PlopTypes.ActionType => ({
						type: 'addMany',
						base,
						destination,
						templateFiles: [
							`${base}/**/**.hbs`,
							`${base}/.cta.json.hbs`,
							`${base}/public/.assetsignore.hbs`,
						],
						data: answers,
						skipIfExists: true,
					})),
					{ type: 'pnpmInstall' },
					{ type: 'pnpmFix' },
					{ type: 'pnpmInstall' },
				]

				return actions
			},
		})
	}

	setGenerator(plop, 'workflows-worker', {
		description: 'Create a new Cloudflare Workflows Worker in <dir>/<name>/',
		prompts: [
			...dirPrompt('apps'),
			{
				type: 'input',
				name: 'name',
				message: 'name of worker',
				validate: nameValidator,
			},
			{
				type: 'input',
				name: 'workflowName',
				message: 'name of Workflow',
				validate: nameValidator,
			},
		],
		actions: (data: unknown) => {
			const answers = NewWorkflowsAnswers.parse(data)
			process.chdir(answers.turbo.paths.root)
			const destination = packageDestination(
				answers.turbo.paths,
				slugifyText(answers.name),
				answers.dir ?? 'apps'
			)

			const actions: PlopTypes.Actions = [
				{
					type: 'addMany',
					base: 'templates/workflows-worker',
					destination,
					templateFiles: ['templates/workflows-worker/**/**.hbs'],
					data: answers,
					skipIfExists: true,
				},
				{ type: 'pnpmInstall' },
				{ type: 'pnpmFix' },
				{ type: 'pnpmInstall' },
			]

			return actions
		},
	})

	setGenerator(plop, 'new-package', {
		description: 'Create a new shared TypeScript package in <dir>/<name>/',
		prompts: [
			...dirPrompt('packages'),
			{
				type: 'input',
				name: 'name',
				message: 'name of package',
				validate: nameValidator,
			},
			{
				type: 'confirm',
				name: 'usedInWorkers',
				message: 'Will this package be used within Cloudflare Workers?',
				default: true,
			},
		],
		actions: (data: unknown) => {
			const answers = NewPackageAnswers.parse(data)
			process.chdir(answers.turbo.paths.root)
			const destination = packageDestination(
				answers.turbo.paths,
				slugifyText(answers.name),
				answers.dir
			)

			const actions: PlopTypes.Actions = [
				{
					type: 'addMany',
					base: 'templates/package',
					destination,
					templateFiles: ['templates/package/**/**.hbs'],
					data: {
						...answers,
						tsconfigType: answers.usedInWorkers ? 'workers-lib.json' : 'lib.json',
					},
				},
				{ type: 'fixDepsAndFormat' },
				{ type: 'pnpmInstall' },
			]

			return actions
		},
	})

	// Registered last so it only lists the generators above.
	plop.setGenerator('list', {
		description: 'List every generator with its description and --args usage',
		prompts: [],
		actions: [
			() => {
				console.log(
					generators
						.map(({ name, description, usage }) => `${name}\n  ${description}\n  ${usage}`)
						.join('\n\n')
				)
				return 'listed'
			},
		],
	})
}
